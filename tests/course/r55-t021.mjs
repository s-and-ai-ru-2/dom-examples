import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function startStaticServer(rootDir) {
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || "/").split("?")[0];
    const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
    let filePath = path.join(rootDir, safePath === "/" ? "index.html" : safePath);

    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function waitForServer(url) {
  const res = await fetch(url);
  assert.equal(res.status, 200, `Expected server readiness 200 for ${url}`);
}

async function run() {
  const { server, baseUrl } = await startStaticServer(repoRoot);
  let browser;
  let context;

  try {
    const targetUrl = `${baseUrl}/local-font-access/index.html`;
    await waitForServer(targetUrl);

    browser = await chromium.launch();
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    // Stub Local Font Access API so the check does not require OS font permission.
    await page.addInitScript(() => {
      window.queryLocalFonts = async () => [
        { family: "Georgia", fullName: "Georgia Regular" },
        { family: "Courier New", fullName: "Courier New Regular" },
        { family: "Verdana", fullName: "Verdana Regular" },
      ];
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

    // Ensure no positive tabindex values exist on the page.
    const positiveTabindexCount = await page.evaluate(() => {
      return [...document.querySelectorAll("[tabindex]")].filter(
        (el) => Number(el.getAttribute("tabindex")) > 0
      ).length;
    });
    assert.equal(
      positiveTabindexCount,
      0,
      "Page must not introduce positive tabindex attributes"
    );

    // 1. Tab to the start button and verify visible focus.
    await page.keyboard.press("Tab");
    const buttonFocus = await page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      return {
        tagName: el?.tagName,
        text: el?.textContent?.trim(),
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
        focusVisible: el?.matches(":focus-visible") ?? false,
      };
    });
    assert.equal(buttonFocus.tagName, "BUTTON");
    assert.equal(buttonFocus.text, "Get your local fonts");
    assert.equal(buttonFocus.focusVisible, true);
    assert.notEqual(buttonFocus.outlineStyle, "none");
    assert.ok(buttonFocus.outlineWidth > 0, "Button focus outline must be visible");

    // 2. Activate start button via Enter and verify focus moves to #font-select.
    await page.keyboard.press("Enter");
    await page.waitForSelector("#font-select", { state: "visible" });

    const selectAfterActivate = await page.evaluate(() => {
      const el = document.activeElement;
      const select = document.querySelector("#font-select");
      const sample = document.querySelector(".sample-text");
      const style = getComputedStyle(select);
      return {
        activeId: el?.id,
        optionCount: select.options.length,
        selectedValue: select.value,
        sampleFont: sample.style.fontFamily,
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
        focusVisible: select.matches(":focus-visible"),
      };
    });
    assert.equal(
      selectAfterActivate.activeId,
      "font-select",
      "Focus must transfer to #font-select when start button hides"
    );
    assert.equal(selectAfterActivate.optionCount, 3);
    assert.equal(selectAfterActivate.selectedValue, "Georgia");
    assert.match(selectAfterActivate.sampleFont, /Georgia/);
    assert.equal(selectAfterActivate.focusVisible, true);
    assert.notEqual(selectAfterActivate.outlineStyle, "none");
    assert.ok(selectAfterActivate.outlineWidth > 0);

    // 3. Operate #font-select via keyboard typeahead ("c" -> "Courier New Regular") and assert DOM update.
    await page.keyboard.press("KeyC");
    const afterKeySelect = await page.evaluate(() => {
      const select = document.querySelector("#font-select");
      const sample = document.querySelector(".sample-text");
      return {
        selectedIndex: select.selectedIndex,
        selectedValue: select.value,
        sampleFont: sample.style.fontFamily,
      };
    });
    assert.equal(afterKeySelect.selectedIndex, 1);
    assert.equal(afterKeySelect.selectedValue, "Courier New");
    assert.match(afterKeySelect.sampleFont, /Courier New/);

    // 4. Verify Tab traversal continues cleanly to links and Shift+Tab returns to #font-select.
    await page.keyboard.press("Tab");
    const firstLinkHref = await page.evaluate(
      () => document.activeElement?.getAttribute("href")
    );
    assert.match(firstLinkHref || "", /Local_Font_Access_API/);

    await page.keyboard.press("Tab");
    const secondLinkHref = await page.evaluate(
      () => document.activeElement?.getAttribute("href")
    );
    assert.match(secondLinkHref || "", /local-font-access/);

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    const backToSelectId = await page.evaluate(() => document.activeElement?.id);
    assert.equal(backToSelectId, "font-select");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors: ${consoleErrors.join("; ")}`
    );

    console.log("R55-T021 PASS:", {
      buttonFocus: buttonFocus.text,
      selectFocusId: selectAfterActivate.activeId,
      initialFont: selectAfterActivate.selectedValue,
      updatedFont: afterKeySelect.selectedValue,
    });
  } finally {
    await context?.close();
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error("R55-T021 FAIL:", err);
  process.exitCode = 1;
});

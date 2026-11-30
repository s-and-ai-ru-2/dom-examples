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

async function checkViewport(browser, targetUrl, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  try {
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

    // Trigger long preformatted output inside #console to exercise horizontal overflow containment.
    await page.evaluate(() => {
      const consoleEl = document.querySelector("#console");
      consoleEl.textContent =
        "Error: SimulatedLongStackTraceWithoutSpaces at http://127.0.0.1:8080/navigation-api/index.html:109:15 -> navigation.intercept()";
    });

    const layout = await page.evaluate(() => {
      const docEl = document.documentElement;
      const h1 = document.querySelector("h1");
      const main = document.querySelector("main");
      const con = document.querySelector("#console");
      const cancel = document.querySelector("#cancel-navigation");
      const delay = document.querySelector("#add-delay");
      const footer = document.querySelector("footer");
      const conStyle = getComputedStyle(con);

      return {
        innerWidth: window.innerWidth,
        docScrollWidth: docEl.scrollWidth,
        console: {
          rect: con.getBoundingClientRect().toJSON(),
          scrollWidth: con.scrollWidth,
          clientWidth: con.clientWidth,
          overflowX: conStyle.overflowX,
          role: con.getAttribute("role"),
          ariaLabel: con.getAttribute("aria-label"),
        },
        controls: {
          cancelRect: cancel.getBoundingClientRect().toJSON(),
          delayRect: delay.getBoundingClientRect().toJSON(),
        },
        orderTops: {
          h1: h1.getBoundingClientRect().top,
          main: main.getBoundingClientRect().top,
          console: con.getBoundingClientRect().top,
          cancel: cancel.getBoundingClientRect().top,
          delay: delay.getBoundingClientRect().top,
          footer: footer.getBoundingClientRect().top,
        },
      };
    });

    assert.ok(
      layout.docScrollWidth <= layout.innerWidth,
      `Unexpected horizontal overflow at ${viewport.width}x${viewport.height}: scrollWidth=${layout.docScrollWidth} > innerWidth=${layout.innerWidth}`
    );

    // #console must stay within viewport and remain an intentionally scrollable, labelled region.
    assert.ok(layout.console.rect.left >= 0);
    assert.ok(layout.console.rect.right <= layout.innerWidth);
    assert.equal(layout.console.overflowX, "auto");
    assert.equal(layout.console.role, "region");
    assert.ok(
      layout.console.ariaLabel && layout.console.ariaLabel.length > 0,
      "#console scrollable region must have an accessible aria-label"
    );

    if (viewport.width === 360) {
      assert.ok(
        layout.console.scrollWidth > layout.console.clientWidth,
        "#console should preserve intentional horizontal scrollability for long preformatted output at 360px"
      );
    }

    // Controls must not be clipped horizontally and must preserve expected content order.
    for (const [name, rect] of Object.entries(layout.controls)) {
      assert.ok(rect.width > 0 && rect.height > 0, `${name} must have non-zero size`);
      assert.ok(rect.left >= 0 && rect.right <= layout.innerWidth, `${name} clipped horizontally`);
    }

    const { h1, main, console: conTop, cancel, delay, footer } = layout.orderTops;
    assert.ok(h1 < main && main < conTop && conTop < cancel && cancel < delay && delay < footer,
      `Unexpected vertical content order at ${viewport.width}x${viewport.height}: ${JSON.stringify(layout.orderTops)}`
    );

    // Exercise #cancel-navigation + #are-you-sure dialog and #add-delay at both widths.
    await page.check("#cancel-navigation");
    await page.click('main a[href="subpage.html"]');
    await page.waitForSelector("#are-you-sure[open]", { state: "visible" });

    const dialogRect = await page.evaluate(() =>
      document.querySelector("#are-you-sure").getBoundingClientRect().toJSON()
    );
    assert.ok(
      dialogRect.left >= 0 && dialogRect.right <= viewport.width,
      `#are-you-sure dialog overflows viewport at ${viewport.width}x${viewport.height}`
    );

    await page.click('#are-you-sure input[type="submit"]');
    await page.waitForSelector("#are-you-sure:not([open])", { state: "attached" });
    await page.check("#add-delay");
    const delayChecked = await page.isChecked("#add-delay");
    assert.equal(delayChecked, true);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);

    return {
      viewport: `${viewport.width}x${viewport.height}`,
      docScrollWidth: layout.docScrollWidth,
      innerWidth: layout.innerWidth,
      consoleScrollWidth: layout.console.scrollWidth,
      consoleClientWidth: layout.console.clientWidth,
      dialogRight: Math.round(dialogRect.right),
    };
  } finally {
    await context.close();
  }
}

async function run() {
  const { server, baseUrl } = await startStaticServer(repoRoot);
  let browser;

  try {
    const targetUrl = `${baseUrl}/navigation-api/index.html`;
    await waitForServer(targetUrl);

    browser = await chromium.launch();
    const mobile = await checkViewport(browser, targetUrl, { width: 360, height: 800 });
    const desktop = await checkViewport(browser, targetUrl, { width: 1280, height: 800 });

    console.log("R55-T022 PASS:", { mobile, desktop });
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error("R55-T022 FAIL:", err);
  process.exitCode = 1;
});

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
    const targetUrl = `${baseUrl}/insert-adjacent/insertAdjacentText.html`;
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

    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

    // 1. Empty input triggers meaningful error state without altering target paragraph.
    await page.click("button.before");
    const emptyState = await page.evaluate(() => {
      const status = document.querySelector(".status");
      const para = document.querySelector("section p");
      return {
        statusText: status.textContent.trim(),
        hasErrorClass: status.classList.contains("error"),
        statusColor: getComputedStyle(status).color,
        paraText: para.textContent,
      };
    });
    assert.equal(emptyState.statusText, "Please enter some text before inserting.");
    assert.equal(emptyState.hasErrorClass, true);
    assert.equal(emptyState.paraText, "This is my text");

    // 2. Whitespace-only input also keeps the empty/error fallback state.
    await page.fill("input", "   ");
    await page.click("button.after");
    const whitespaceState = await page.evaluate(() => ({
      statusText: document.querySelector(".status").textContent.trim(),
      hasErrorClass: document.querySelector(".status").classList.contains("error"),
      paraText: document.querySelector("section p").textContent,
    }));
    assert.equal(whitespaceState.statusText, "Please enter some text before inserting.");
    assert.equal(whitespaceState.hasErrorClass, true);
    assert.equal(whitespaceState.paraText, "This is my text");

    // 3. Recovery with valid input updates target text and clears error state.
    await page.fill("input", "Hello ");
    await page.click("button.before");
    const afterBeforeInsert = await page.evaluate(() => ({
      statusText: document.querySelector(".status").textContent.trim(),
      hasErrorClass: document.querySelector(".status").classList.contains("error"),
      hasInfoClass: document.querySelector(".status").classList.contains("info"),
      paraText: document.querySelector("section p").textContent,
    }));
    assert.equal(afterBeforeInsert.hasErrorClass, false);
    assert.equal(afterBeforeInsert.hasInfoClass, true);
    assert.equal(afterBeforeInsert.statusText, "Text inserted.");
    assert.equal(afterBeforeInsert.paraText, "Hello This is my text");

    await page.fill("input", " world!");
    await page.click("button.after");
    const afterAfterInsert = await page.evaluate(
      () => document.querySelector("section p").textContent
    );
    assert.equal(afterAfterInsert, "Hello This is my text world!");

    // 4. Reset restores initial text, input, and status.
    await page.click("button.reset");
    const afterReset = await page.evaluate(() => ({
      paraText: document.querySelector("section p").textContent,
      inputValue: document.querySelector("input").value,
      statusText: document.querySelector(".status").textContent.trim(),
      statusClass: document.querySelector(".status").className,
    }));
    assert.equal(afterReset.paraText, "This is my text");
    assert.equal(afterReset.inputValue, "");
    assert.equal(afterReset.statusText, "");
    assert.equal(afterReset.statusClass, "status");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors: ${consoleErrors.join("; ")}`
    );

    console.log("R55-T023 PASS:", {
      emptyError: emptyState.statusText,
      recoveredText: afterAfterInsert,
      resetText: afterReset.paraText,
    });
  } finally {
    await context?.close();
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error("R55-T023 FAIL:", err);
  process.exitCode = 1;
});

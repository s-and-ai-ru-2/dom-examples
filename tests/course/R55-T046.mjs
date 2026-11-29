// tests/course/r55-t046.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const TASK_ID = "R55-T046";
const ROOT = process.cwd();
const WORK_DIR = path.join(ROOT, "work", TASK_ID);
fs.mkdirSync(WORK_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function startServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || "/").split("?")[0];
      let filePath = path.join(rootDir, cleanUrl === "/" ? "index.html" : cleanUrl);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

let server;
let browser;
const report = {
  task: TASK_ID,
  target: "mediaquerylist/index.html",
  versions: { node: process.version },
  cases: {},
};

try {
  const started = await startServer(ROOT);
  server = started.server;
  const baseUrl = `http://127.0.0.1:${started.port}/mediaquerylist/index.html`;

  browser = await chromium.launch();

  // 1. Feature-present path (desktop width -> wide, then narrow -> narrow)
  const ctxPresent = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const pagePresent = await ctxPresent.newPage();
  const pageErrorsPresent = [];
  pagePresent.on("pageerror", (err) => pageErrorsPresent.push(String(err)));

  await pagePresent.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const wideText = (await pagePresent.locator("p").first().textContent())?.trim() || "";
  const wideBg = await pagePresent.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.ok(wideText.length > 0, "Expected non-empty paragraph text on wide viewport");

  await pagePresent.setViewportSize({ width: 480, height: 700 });
  await pagePresent.waitForTimeout(100);
  const narrowText = (await pagePresent.locator("p").first().textContent())?.trim() || "";
  const narrowBg = await pagePresent.evaluate(() => getComputedStyle(document.body).backgroundColor);

  assert.equal(pageErrorsPresent.length, 0, `Unexpected page errors: ${pageErrorsPresent.join("; ")}`);
  assert.notEqual(narrowText, wideText, "Expected paragraph text to update across viewport breakpoint");
  assert.notEqual(narrowBg, wideBg, "Expected body background color to update across viewport breakpoint");

  report.cases.featurePresent = { wideText, wideBg, narrowText, narrowBg };
  await ctxPresent.close();

  // 2. Feature-absent path (window.matchMedia removed/stubbed as unsupported)
  const ctxAbsent = await browser.newContext({ viewport: { width: 800, height: 700 } });
  const pageAbsent = await ctxAbsent.newPage();
  const pageErrorsAbsent = [];
  pageAbsent.on("pageerror", (err) => pageErrorsAbsent.push(String(err)));

  await pageAbsent.addInitScript(() => {
    Object.defineProperty(window, "matchMedia", {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });

  await pageAbsent.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const bodyTextAbsent = ((await pageAbsent.locator("body").textContent()) || "").trim();
  assert.ok(bodyTextAbsent.length > 0, "Page should still render readable content when matchMedia is absent");
  assert.equal(
    pageErrorsAbsent.length,
    0,
    `Stubbed unsupported matchMedia caused unhandled page error: ${pageErrorsAbsent.join("; ")}`
  );

  report.cases.featureAbsent = {
    matchMediaType: await pageAbsent.evaluate(() => typeof window.matchMedia),
    bodyTextSample: bodyTextAbsent.slice(0, 200),
  };
  await ctxAbsent.close();

  fs.writeFileSync(path.join(WORK_DIR, "result.json"), JSON.stringify(report, null, 2));
  console.log(`${TASK_ID} passed.`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.close();
}
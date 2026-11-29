import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const projectRoot = process.cwd();
const pagePath = path.join(projectRoot, "resize-event", "index.html");
const evidenceDirectory = path.join(projectRoot, "work", "R55-T044");

const server = http.createServer(async (request, response) => {
  try {
    const requestPath = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname
    );
    const requestedFile = path.resolve(projectRoot, `.${requestPath}`);

    if (
      requestedFile !== projectRoot &&
      !requestedFile.startsWith(`${projectRoot}${path.sep}`)
    ) {
      response.writeHead(403).end("Forbidden");
      return;
    }

    const contents = await fs.readFile(requestedFile);
    response.writeHead(200, {
      "Content-Type": requestedFile.endsWith(".html")
        ? "text/html; charset=utf-8"
        : "application/octet-stream",
    });
    response.end(contents);
  } catch {
    response.writeHead(404).end("Not found");
  }
});

async function startServer() {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const baseURL = `http://127.0.0.1:${address.port}`;
  const response = await fetch(`${baseURL}/resize-event/index.html`);
  assert.equal(response.status, 200, "The local server should be ready");
  return baseURL;
}

async function run() {
  await fs.access(pagePath);
  await fs.mkdir(evidenceDirectory, { recursive: true });

  let browser;
  try {
    const baseURL = await startServer();
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    try {
      // Instrument resize listener registration before the page script runs.
      await page.addInitScript(() => {
        window.__resizeMetrics = { registrations: 0, calls: 0 };
        const addEventListener = window.addEventListener.bind(window);
        window.addEventListener = function (type, listener, options) {
          if (type !== "resize") {
            return addEventListener(type, listener, options);
          }

          window.__resizeMetrics.registrations += 1;
          const measuredListener = function (...args) {
            window.__resizeMetrics.calls += 1;
            return listener.apply(this, args);
          };
          return addEventListener(type, measuredListener, options);
        };
      });

      const response = await page.goto(`${baseURL}/resize-event/index.html`, {
        waitUntil: "load",
      });
      assert.equal(response.status(), 200, "The example should load");

      const initial = await page.evaluate(() => ({
        heightCount: document.querySelectorAll("#height").length,
        widthCount: document.querySelectorAll("#width").length,
        height: document.querySelector("#height").textContent,
        width: document.querySelector("#width").textContent,
        innerHeight: String(window.innerHeight),
        innerWidth: String(window.innerWidth),
        registrations: window.__resizeMetrics.registrations,
        calls: window.__resizeMetrics.calls,
      }));

      assert.equal(initial.heightCount, 1);
      assert.equal(initial.widthCount, 1);
      assert.equal(initial.height, initial.innerHeight);
      assert.equal(initial.width, initial.innerWidth);
      assert.equal(initial.registrations, 1, "The page should add one resize listener");
      assert.equal(initial.calls, 0, "Initial values should not require a resize event");

      const viewportResults = [];
      const viewports = [
        { width: 640, height: 480 },
        { width: 1024, height: 768 },
      ];
      for (const [index, viewport] of viewports.entries()) {
        await page.setViewportSize(viewport);
        await page.waitForFunction(
          ({ width, height, expectedCalls }) =>
            document.querySelector("#width")?.textContent === String(width) &&
            document.querySelector("#height")?.textContent === String(height) &&
            window.__resizeMetrics.calls === expectedCalls,
          { ...viewport, expectedCalls: index + 1 }
        );

        const current = await page.evaluate(() => ({
          heightCount: document.querySelectorAll("#height").length,
          widthCount: document.querySelectorAll("#width").length,
          height: document.querySelector("#height").textContent,
          width: document.querySelector("#width").textContent,
          registrations: window.__resizeMetrics.registrations,
          calls: window.__resizeMetrics.calls,
        }));
        assert.equal(current.heightCount, 1);
        assert.equal(current.widthCount, 1);
        assert.equal(current.height, String(viewport.height));
        assert.equal(current.width, String(viewport.width));
        assert.equal(current.registrations, 1);
        assert.equal(current.calls, index + 1);
        viewportResults.push({ viewport, ...current });
      }

      assert.deepEqual(pageErrors, [], "The page should not throw JavaScript errors");
      await page.screenshot({
        path: path.join(evidenceDirectory, "after-two-resizes.png"),
        fullPage: true,
      });

      const require = createRequire(import.meta.url);
      const playwrightVersion = require("playwright/package.json").version;
      const report = [
        "# R55-T044 — Resize event repeat-interaction results",
        "",
        "## Environment",
        "",
        `- Node.js: ${process.version}`,
        `- Playwright: ${playwrightVersion}`,
        `- Chromium: ${browser.version()}`,
        "- Starting viewport: 800×600",
        "",
        "## Baseline before the change",
        "",
        "The page registered one resize handler but left both output fields blank until the first resize event. The handler updates existing spans; it creates no timers or DOM nodes.",
        "",
        "## Expected versus actual after the change",
        "",
        "| Check | Expected | Actual | Status |",
        "| --- | --- | --- | --- |",
        "| Initial dimensions | Current height and width on page load | Populated at 600px × 800px | PASS |",
        ...viewportResults.map(
          (result, index) =>
            `| Resize ${index + 1} | One listener call; one output node per dimension | ${result.height}px × ${result.width}px; ${result.calls} call(s); one node each | PASS |`
        ),
        "| Unexpected JavaScript errors | None | None | PASS |",
        "",
        "## Evidence files",
        "",
        "- `after-two-resizes.png`",
        "",
      ];
      await fs.writeFile(
        path.join(evidenceDirectory, "results.md"),
        report.join("\n")
      );
      console.log("PASS: initial dimensions are displayed");
      console.log("PASS: two resize interactions each invoke one handler");
      console.log("PASS: output nodes are not duplicated");
    } finally {
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

await run();

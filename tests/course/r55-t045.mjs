import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const projectRoot = process.cwd();
const pagePath = path.join(projectRoot, "visual-viewport-api", "index.html");
const evidenceDirectory = path.join(projectRoot, "work", "R55-T045");
const viewport = { width: 1280, height: 720 };

const server = http.createServer(async (request, response) => {
  try {
    const requestPath = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname
    );
    const requestedFile = path.resolve(projectRoot, `.${requestPath}`);

    if (!requestedFile.startsWith(`${projectRoot}${path.sep}`)) {
      response.writeHead(403).end("Forbidden");
      return;
    }

    const contents = await fs.readFile(requestedFile);
    const contentType = requestedFile.endsWith(".html")
      ? "text/html; charset=utf-8"
      : requestedFile.endsWith(".js")
        ? "text/javascript; charset=utf-8"
        : requestedFile.endsWith(".css")
          ? "text/css; charset=utf-8"
          : "application/octet-stream";
    response.writeHead(200, { "Content-Type": contentType });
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
  const response = await fetch(`${baseURL}/visual-viewport-api/index.html`);
  assert.equal(response.status, 200, "The documented local server should be ready");
  return baseURL;
}

async function runContext(browser, baseURL, contextNumber) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    reducedMotion: "reduce",
  });

  try {
    const page = await context.newPage();
    const pageErrors = [];
    const externalRequests = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/*", async (route) => {
      const requestURL = new URL(route.request().url());
      if (requestURL.origin !== new URL(baseURL).origin) {
        externalRequests.push(requestURL.href);
        await route.abort();
        return;
      }
      await route.continue();
    });

    // The browser's real visual viewport varies with zoom and device state.
    // Install a local event-capable fixture before the example script executes.
    await page.addInitScript(() => {
      const state = { offsetLeft: 0, offsetTop: 0 };
      const fixture = new EventTarget();
      const handlers = new Map();
      Object.defineProperties(fixture, {
        offsetLeft: { get: () => state.offsetLeft },
        offsetTop: { get: () => state.offsetTop },
        onresize: {
          get: () => handlers.get("resize") ?? null,
          set: (handler) => {
            const previous = handlers.get("resize");
            if (previous) fixture.removeEventListener("resize", previous);
            if (typeof handler === "function") {
              handlers.set("resize", handler);
              fixture.addEventListener("resize", handler);
            }
          },
        },
        onscroll: {
          get: () => handlers.get("scroll") ?? null,
          set: (handler) => {
            const previous = handlers.get("scroll");
            if (previous) fixture.removeEventListener("scroll", previous);
            if (typeof handler === "function") {
              handlers.set("scroll", handler);
              fixture.addEventListener("scroll", handler);
            }
          },
        },
        onscrollend: {
          get: () => handlers.get("scrollend") ?? null,
          set: (handler) => {
            const previous = handlers.get("scrollend");
            if (previous) fixture.removeEventListener("scrollend", previous);
            if (typeof handler === "function") {
              handlers.set("scrollend", handler);
              fixture.addEventListener("scrollend", handler);
            }
          },
        },
      });
      fixture.setOffsets = (offsetLeft, offsetTop, eventType = "scroll") => {
        state.offsetLeft = offsetLeft;
        state.offsetTop = offsetTop;
        fixture.dispatchEvent(new Event(eventType));
      };
      window.__visualViewportFixture = fixture;
      Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: fixture,
      });
    });

    const response = await page.goto(`${baseURL}/visual-viewport-api/index.html`, {
      waitUntil: "load",
    });
    assert.equal(response.status(), 200, "The example should load from localhost");
    await page.waitForFunction(
      () => document.querySelector("#visual-info")?.textContent?.startsWith("Visual viewport left:")
    );

    const initial = await page.evaluate(() => {
      const output = document.querySelector("#output");
      const style = getComputedStyle(output);
      const bounds = output.getBoundingClientRect();
      return {
        instructions: document.querySelector("#instructions").textContent.trim(),
        visualInfo: document.querySelector("#visual-info").textContent,
        windowInfo: document.querySelector("#window-info").textContent,
        position: style.position,
        top: style.top,
        left: style.left,
        background: style.backgroundColor,
        bounds: { x: bounds.x, y: bounds.y },
        viewport: { width: innerWidth, height: innerHeight, scale: devicePixelRatio },
      };
    });

    assert.match(initial.instructions, /scrolling around and pinch-zooming/i);
    assert.equal(initial.visualInfo, "Visual viewport left: 0.00 top: 0.00");
    assert.equal(initial.windowInfo, "Window scrollX: 0.00 scrollY: 0.00");
    assert.equal(initial.position, "fixed");
    assert.equal(initial.top, "10px");
    assert.equal(initial.left, "10px");
    assert.equal(initial.background, "rgb(0, 255, 0)");
    assert.deepEqual(initial.bounds, { x: 10, y: 10 });
    assert.deepEqual(initial.viewport, { ...viewport, scale: 1 });

    const afterScroll = await page.evaluate(() => {
      window.__visualViewportFixture.setOffsets(13.25, 21.5, "scroll");
      const output = document.querySelector("#output");
      const style = getComputedStyle(output);
      return {
        visualInfo: document.querySelector("#visual-info").textContent,
        windowInfo: document.querySelector("#window-info").textContent,
        top: style.top,
        left: style.left,
        background: style.backgroundColor,
      };
    });
    assert.deepEqual(afterScroll, {
      visualInfo: "Visual viewport left: 13.25 top: 21.50",
      windowInfo: "Window scrollX: 0.00 scrollY: 0.00",
      top: "31.5px",
      left: "23.25px",
      background: "rgb(255, 255, 0)",
    });

    const afterScrollEnd = await page.evaluate(() => {
      window.__visualViewportFixture.dispatchEvent(new Event("scrollend"));
      const style = getComputedStyle(document.querySelector("#output"));
      return {
        visualInfo: document.querySelector("#visual-info").textContent,
        top: style.top,
        left: style.left,
        background: style.backgroundColor,
      };
    });
    assert.deepEqual(afterScrollEnd, {
      visualInfo: "Visual viewport left: 13.25 top: 21.50",
      top: "31.5px",
      left: "23.25px",
      background: "rgb(0, 255, 0)",
    });

    const afterWindowResize = await page.evaluate(() => {
      window.__visualViewportFixture.setOffsets(4, 8, "resize");
      window.dispatchEvent(new Event("resize"));
      const style = getComputedStyle(document.querySelector("#output"));
      return {
        visualInfo: document.querySelector("#visual-info").textContent,
        top: style.top,
        left: style.left,
        background: style.backgroundColor,
      };
    });
    assert.deepEqual(afterWindowResize, {
      visualInfo: "Visual viewport left: 4.00 top: 8.00",
      top: "18px",
      left: "14px",
      background: "rgb(255, 255, 0)",
    });
    assert.deepEqual(pageErrors, [], "The example should not throw page errors");
    assert.deepEqual(externalRequests, [], "The check should make no external requests");

    await page.screenshot({
      path: path.join(evidenceDirectory, `context-${contextNumber}.png`),
      fullPage: false,
    });

    return { initial, afterScroll, afterScrollEnd, afterWindowResize };
  } finally {
    await context.close();
  }
}

async function run() {
  await fs.access(pagePath);
  await fs.mkdir(evidenceDirectory, { recursive: true });

  let browser;
  try {
    const baseURL = await startServer();
    browser = await chromium.launch({ headless: true });
    const first = await runContext(browser, baseURL, 1);
    const second = await runContext(browser, baseURL, 2);
    assert.deepEqual(second, first, "Fresh contexts should produce identical results");

    const require = createRequire(import.meta.url);
    const playwrightVersion = require("playwright/package.json").version;
    const results = [
      "# R55-T045 — Deterministic visual viewport results",
      "",
      "## Environment and fixtures",
      "",
      `- Node.js: ${process.version}`,
      `- Playwright: ${playwrightVersion}`,
      `- Chromium: ${browser.version()}`,
      `- Fixed viewport: ${viewport.width}×${viewport.height} CSS pixels; device scale factor 1; touch disabled`,
      "- `window.visualViewport` is replaced before page scripts run with a local EventTarget fixture; no public API or physical zoom is used.",
      "- Requests are restricted to the local test server; external requests fail the check.",
      "",
      "## Baseline before the check was added",
      "",
      "The page reads `visualViewport.offsetLeft` and `offsetTop` on load, positions the fixed `#output` box ten pixels beyond those offsets on resize/scroll, colors it yellow during those events and lime on scrollend, and displays window scroll coordinates. No external script, image, font, clock, or random source is part of the example.",
      "",
      "## Expected versus actual",
      "",
      "| Check | Expected | Actual | Status |",
      "| --- | --- | --- | --- |",
      `| Initial DOM and layout | Default texts, fixed box at 10px/10px, lime, ${viewport.width}×${viewport.height} viewport | Passed in both contexts | PASS |`,
      "| Visual viewport scroll | Text reports 13.25/21.50; box at 23.25px/31.5px; yellow | Passed in both contexts | PASS |",
      "| Scroll end | Text retained; box positions retained; lime | Passed in both contexts | PASS |",
      "| Window resize | Text reports 4/8; box at 14px/18px; yellow | Passed in both contexts | PASS |",
      "| Determinism | Both fresh contexts return identical asserted state | Deep equality passed | PASS |",
      "| Page errors and external requests | None | None | PASS |",
      "",
      "## Evidence files",
      "",
      "- `context-1.png`",
      "- `context-2.png`",
      "",
    ].join("\n");
    await fs.writeFile(path.join(evidenceDirectory, "results.md"), results);
    console.log("PASS: initial DOM and fixed layout are deterministic");
    console.log("PASS: visual viewport scroll and scrollend effects match expectations");
    console.log("PASS: two fresh contexts produce identical state with no external requests or page errors");
  } finally {
    if (browser) await browser.close();
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

await run();

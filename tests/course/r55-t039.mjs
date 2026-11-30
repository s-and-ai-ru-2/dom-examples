import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORK_DIR = path.join(REPO_ROOT, "work", "R55-T039");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function startServer(rootDir) {
  const server = http.createServer((req, res) => {
    const cleanUrl = (req.url || "/").split("?")[0];
    const relPath = cleanUrl === "/" ? "/index.html" : cleanUrl;
    const filePath = path.resolve(rootDir, `.${relPath}`);
    if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function checkViewport(browser, baseUrl, width, height, pageErrors, consoleErrors) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => pageErrors.push(`${width}px: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`${width}px: ${msg.text()}`);
  });

  // Stub requestPointerLock so headless verification does not depend on hardware pointer-lock prompts.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = async function () {
      Object.defineProperty(document, "pointerLockElement", {
        configurable: true,
        get: () => this,
      });
      document.dispatchEvent(new Event("pointerlockchange"));
    };
  });

  await page.goto(`${baseUrl}/pointer-lock/index.html`, { waitUntil: "domcontentloaded" });
  await page.keyboard.press("Tab");

  const result = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const info = document.querySelector(".information");
    const tracker = document.querySelector("#tracker");
    const active = document.activeElement;
    const activeStyle = active ? getComputedStyle(active) : null;
    const canvasRect = canvas?.getBoundingClientRect();
    const infoRect = info?.getBoundingClientRect();
    return {
      reducedMotionMatched: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      animationCount: document.getAnimations().length,
      activeTag: active?.tagName,
      focusVisibleMatches: active?.matches(":focus-visible") ?? false,
      outlineStyle: activeStyle?.outlineStyle,
      outlineWidthPx: activeStyle ? parseFloat(activeStyle.outlineWidth) : 0,
      hasTracker: Boolean(tracker),
      infoVisible: Boolean(infoRect && infoRect.width > 0 && infoRect.height > 0),
      canvasVisible: Boolean(canvasRect && canvasRect.width > 0 && canvasRect.height > 0),
      docScrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });

  // Verify stubbed pointer lock via Enter key + mousemove updates #tracker
  await page.keyboard.press("Enter");
  await page.mouse.move(100, 100);
  const trackerText = await page.locator("#tracker").textContent();

  await context.close();
  return { ...result, trackerText };
}

async function run() {
  const { server, baseUrl } = await startServer(REPO_ROOT);
  const browser = await chromium.launch();

  try {
    const pageErrors = [];
    const consoleErrors = [];

    const desktop = await checkViewport(browser, baseUrl, 1280, 720, pageErrors, consoleErrors);
    const mobile = await checkViewport(browser, baseUrl, 375, 667, pageErrors, consoleErrors);

    for (const [label, obs] of [
      ["desktop-1280", desktop],
      ["mobile-375", mobile],
    ]) {
      assert.equal(obs.reducedMotionMatched, true, `${label}: reduced-motion should match`);
      assert.equal(obs.animationCount, 0, `${label}: expected no CSS animations`);
      assert.equal(obs.activeTag, "CANVAS", `${label}: Tab should focus canvas`);
      assert.equal(obs.focusVisibleMatches, true, `${label}: :focus-visible should match`);
      assert.notEqual(obs.outlineStyle, "none", `${label}: focus outline must be visible`);
      assert.ok(obs.outlineWidthPx >= 2, `${label}: outlineWidthPx=${obs.outlineWidthPx}`);
      assert.equal(obs.hasTracker, true, `${label}: #tracker must exist`);
      assert.equal(obs.infoVisible, true, `${label}: .information must be visible`);
      assert.equal(obs.canvasVisible, true, `${label}: canvas must be visible`);
      assert.ok(
        obs.docScrollWidth <= obs.viewportWidth,
        `${label}: horizontal overflow ${obs.docScrollWidth} > ${obs.viewportWidth}`,
      );
      assert.match(obs.trackerText ?? "", /X position: \d+, Y position: \d+/);
    }

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);

    fs.mkdirSync(WORK_DIR, { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "course", "package.json"), "utf8"));
    const report = {
      task: "R55-T039",
      page: "pointer-lock/index.html",
      toolVersions: {
        node: process.version,
        playwright: pkg.dependencies.playwright,
        browser: browser.version(),
      },
      inputs: {
        viewports: ["1280x720", "375x667"],
        reducedMotion: "reduce",
      },
      expected: {
        animationCount: 0,
        activeTag: "CANVAS",
        focusOutlineVisible: true,
        noHorizontalOverflow: true,
      },
      actual: { desktop, mobile, pageErrors, consoleErrors },
      passed: true,
    };
    fs.writeFileSync(path.join(WORK_DIR, "changed.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log("R55-T039 PASSED");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("R55-T039 FAILED:", err);
  process.exit(1);
});

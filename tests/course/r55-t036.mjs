import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORK_DIR = path.join(REPO_ROOT, "work", "R55-T036");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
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

async function run() {
  const { server, baseUrl } = await startServer(REPO_ROOT);
  const browser = await chromium.launch();

  try {
    const pageErrors = [];
    const consoleErrors = [];

    // 1. Feature-present path
    const supportedCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page1 = await supportedCtx.newPage();
    page1.on("pageerror", (err) => pageErrors.push(`supported: ${err.message}`));
    page1.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`supported: ${msg.text()}`);
    });

    await page1.goto(`${baseUrl}/view-transitions/mpa/index.html`, { waitUntil: "networkidle" });

    const supportedState = await page1.evaluate(() => {
      const link = document.querySelector("a");
      const img = document.querySelector("img");
      const status = document.querySelector("[data-vt-status]");
      const imgStyle = img ? getComputedStyle(img) : null;
      return {
        title: document.title,
        linkHref: link?.getAttribute("href"),
        linkText: link?.textContent?.trim(),
        imgAlt: img?.getAttribute("alt"),
        imgComplete: img?.complete,
        imgNaturalWidth: img?.naturalWidth,
        imgObjectFit: imgStyle?.objectFit,
        statusState: status?.getAttribute("data-state"),
        statusText: status?.textContent?.trim(),
      };
    });

    assert.equal(supportedState.linkHref, "page2.html");
    assert.equal(supportedState.imgComplete, true);
    assert.ok(supportedState.imgNaturalWidth > 0, "Expected image to load");
    assert.equal(supportedState.imgObjectFit, "cover");
    assert.equal(supportedState.statusState, "supported");
    assert.match(supportedState.statusText, /supported/i);

    await page1.click('a[href="page2.html"]');
    await page1.waitForURL("**/view-transitions/mpa/page2.html");
    const page2Title = await page1.title();
    assert.match(page2Title, /Page 2/);
    await supportedCtx.close();

    // 2. Feature-absent path (stubbed unsupported browser)
    const unsupportedCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await unsupportedCtx.addInitScript(() => {
      const origSupports = CSS.supports.bind(CSS);
      CSS.supports = (arg1, arg2) => {
        if (typeof arg1 === "string" && arg1.includes("view-transition")) {
          return false;
        }
        return arg2 === undefined ? origSupports(arg1) : origSupports(arg1, arg2);
      };
      delete window.CSSViewTransitionRule;
      delete window.onpagereveal;
    });

    const page2 = await unsupportedCtx.newPage();
    page2.on("pageerror", (err) => pageErrors.push(`unsupported: ${err.message}`));
    page2.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`unsupported: ${msg.text()}`);
    });

    await page2.goto(`${baseUrl}/view-transitions/mpa/index.html`, { waitUntil: "networkidle" });

    const unsupportedState = await page2.evaluate(() => {
      const link = document.querySelector("a");
      const status = document.querySelector("[data-vt-status]");
      const rect = status?.getBoundingClientRect();
      return {
        statusState: status?.getAttribute("data-state"),
        statusText: status?.textContent?.trim(),
        statusVisible: Boolean(rect && rect.width > 0 && rect.height > 0),
        linkHref: link?.getAttribute("href"),
      };
    });

    assert.equal(unsupportedState.statusState, "unsupported");
    assert.equal(unsupportedState.statusVisible, true);
    assert.match(unsupportedState.statusText, /not supported/i);
    assert.match(unsupportedState.statusText, /standard page navigation/i);

    await page2.click('a[href="page2.html"]');
    await page2.waitForURL("**/view-transitions/mpa/page2.html");
    const fallbackPage2State = await page2.evaluate(() => ({
      title: document.title,
      statusState: document.querySelector("[data-vt-status]")?.getAttribute("data-state"),
    }));
    assert.match(fallbackPage2State.title, /Page 2/);
    assert.equal(fallbackPage2State.statusState, "unsupported");
    await unsupportedCtx.close();

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);

    fs.mkdirSync(WORK_DIR, { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "course", "package.json"), "utf8"));
    const report = {
      task: "R55-T036",
      page: "view-transitions/mpa/index.html",
      toolVersions: {
        node: process.version,
        playwright: pkg.dependencies.playwright,
        browser: browser.version(),
      },
      inputs: {
        supportedPath: "Native Chromium CSS.supports + CSSViewTransitionRule + onpagereveal",
        unsupportedPath: "Stubbed CSS.supports('*view-transition*')=false, deleted CSSViewTransitionRule & onpagereveal",
      },
      expected: {
        supportedStatusState: "supported",
        unsupportedStatusState: "unsupported",
        navigationWorksInBoth: true,
      },
      actual: {
        supportedState,
        page2Title,
        unsupportedState,
        fallbackPage2State,
        pageErrors,
        consoleErrors,
      },
      passed: true,
    };
    fs.writeFileSync(path.join(WORK_DIR, "changed.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log("R55-T036 PASSED");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("R55-T036 FAILED:", err);
  process.exit(1);
});

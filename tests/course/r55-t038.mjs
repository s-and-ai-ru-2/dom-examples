import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORK_DIR = path.join(REPO_ROOT, "work", "R55-T038");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // 1. Verify media-session/index.html baseline & status grid
    await page.goto(`${baseUrl}/media-session/index.html`, { waitUntil: "domcontentloaded" });
    const mainPageState = await page.evaluate(() => {
      const playlist = document.querySelector("#playlist");
      const status = document.querySelector("#status");
      const statusStyle = status ? getComputedStyle(status) : null;
      return {
        title: document.title,
        hasPlaylist: Boolean(playlist),
        hasAudio: Boolean(playlist?.querySelector("audio")),
        hasStatus: Boolean(status),
        statusDisplay: statusStyle?.display,
        initialHeading: status?.querySelector("h3")?.textContent?.trim(),
      };
    });

    assert.equal(mainPageState.hasPlaylist, true);
    assert.equal(mainPageState.hasAudio, true);
    assert.equal(mainPageState.hasStatus, true);
    assert.equal(mainPageState.statusDisplay, "grid");
    assert.equal(mainPageState.initialHeading, "No track is playing");

    // 2. Verify isolated text-companion.html keeps HTML-like payload as plain text
    const payload = `<img src=x onerror="window.__xssExecuted=true"> & <b>bold</b>`;
    await page.goto(`${baseUrl}/media-session/text-companion.html`, { waitUntil: "domcontentloaded" });
    await page.fill("#track-note-input", payload);
    await page.click('button[type="submit"]');

    const companionResult = await page.evaluate(() => {
      const out = document.querySelector("#track-note-output");
      return {
        textContent: out?.textContent ?? "",
        childElementCount: out?.children.length ?? -1,
        xssExecuted: window.__xssExecuted ?? false,
      };
    });

    assert.equal(companionResult.textContent, payload);
    assert.equal(companionResult.childElementCount, 0, "Expected no injected HTML elements");
    assert.equal(companionResult.xssExecuted, false, "Expected no handler execution");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);

    fs.mkdirSync(WORK_DIR, { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "course", "package.json"), "utf8"));
    const report = {
      task: "R55-T038",
      page: "media-session/index.html",
      companionPage: "media-session/text-companion.html",
      toolVersions: {
        node: process.version,
        playwright: pkg.dependencies.playwright,
        browser: browser.version(),
      },
      inputs: {
        payload,
      },
      expected: {
        renderedAsPlainText: payload,
        childElementCount: 0,
        xssExecuted: false,
      },
      actual: {
        mainPageState,
        companionResult,
        pageErrors,
        consoleErrors,
      },
      passed: true,
    };
    fs.writeFileSync(path.join(WORK_DIR, "changed.json"), `${JSON.stringify(report, null, 2)}\n`);
    await context.close();
    console.log("R55-T038 PASSED");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("R55-T038 FAILED:", err);
  process.exit(1);
});

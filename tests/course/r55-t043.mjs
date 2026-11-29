import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const projectRoot = process.cwd();
const pagePath = path.join(projectRoot, "sourcebuffer", "index.html");
const evidenceDirectory = path.join(projectRoot, "work", "R55-T043");
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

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
      "Content-Type":
        contentTypes[path.extname(requestedFile)] ??
        "application/octet-stream",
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
  const response = await fetch(`${baseURL}/sourcebuffer/index.html`);
  assert.equal(response.status, 200, "The local server should be ready");
  return baseURL;
}

async function installMediaSourceFixture(page) {
  await page.addInitScript(() => {
    class FixtureSourceBuffer extends EventTarget {
      appendBuffer(data) {
        this.data = data;
        queueMicrotask(() => this.dispatchEvent(new Event("updateend")));
      }
    }

    class FixtureMediaSource extends EventTarget {
      static isTypeSupported() {
        return true;
      }

      constructor() {
        super();
        this.readyState = "closed";
        queueMicrotask(() => {
          this.readyState = "open";
          this.dispatchEvent(new Event("sourceopen"));
        });
      }

      addSourceBuffer() {
        return new FixtureSourceBuffer();
      }

      endOfStream() {
        this.readyState = "ended";
      }
    }

    window.MediaSource = FixtureMediaSource;
    URL.createObjectURL = () => "blob:http://localhost/sourcebuffer-fixture";
    URL.revokeObjectURL = () => {};
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    HTMLMediaElement.prototype.pause = () => {};
    HTMLMediaElement.prototype.load = () => {};
  });
}

async function run() {
  await fs.access(pagePath);
  await fs.mkdir(evidenceDirectory, { recursive: true });

  let browser;
  try {
    const baseURL = await startServer();
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    try {
      await installMediaSourceFixture(page);
      let assetAttempts = 0;
      await page.route("**/sourcebuffer/frag_bunny.mp4", async (route) => {
        assetAttempts += 1;
        if (assetAttempts === 1) {
          await route.fulfill({
            status: 503,
            contentType: "text/plain",
            body: "fixture: temporary asset failure",
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: "video/mp4",
          body: Buffer.from("restored-video-fixture"),
        });
      });

      const response = await page.goto(`${baseURL}/sourcebuffer/index.html`, {
        waitUntil: "load",
      });
      assert.equal(response.status(), 200, "The example should load");

      const loadButton = page.getByRole("button", { name: "Load" });
      const status = page.getByRole("status");
      assert.equal(await status.innerText(), "Ready to load the video.");

      await loadButton.click();
      await assertStatus(
        page,
        "Unable to load the video. Check the file and try again."
      );
      assert.equal(await loadButton.isEnabled(), true);
      assert.equal(assetAttempts, 1, "The failing fixture should be requested once");

      await page.screenshot({
        path: path.join(evidenceDirectory, "request-error.png"),
        fullPage: true,
      });

      await loadButton.click();
      await assertStatus(page, "Video loaded successfully.");
      assert.equal(assetAttempts, 2, "Retry should fetch the restored fixture");
      assert.equal(await loadButton.isEnabled(), true);
      assert.deepEqual(pageErrors, [], "The page should not throw JavaScript errors");

      await page.screenshot({
        path: path.join(evidenceDirectory, "recovered.png"),
        fullPage: true,
      });

      const require = createRequire(import.meta.url);
      const playwrightVersion = require("playwright/package.json").version;
      const report = [
        "# R55-T043 — SourceBuffer fallback regression results",
        "",
        "## Environment",
        "",
        `- Node.js: ${process.version}`,
        `- Playwright: ${playwrightVersion}`,
        `- Chromium: ${browser.version()}`,
        "- Fixture: first asset request returned HTTP 503; retry returned a restored video fixture",
        "- Media Source Extensions: deterministic test double used for codec-independent checks",
        "",
        "## Baseline before the change",
        "",
        "The page contained only a video and a Load button. It had no user-visible status. The script did not check HTTP response status or empty content, and rejected fetch/buffer operations were not caught.",
        "",
        "## Expected versus actual after the change",
        "",
        "| Check | Expected | Actual | Status |",
        "| --- | --- | --- | --- |",
        "| Asset fixture | First request fails; retry returns restored asset | HTTP 503 followed by HTTP 200 | PASS |",
        "| Initial state | Readable ready message | Ready to load the video. | PASS |",
        "| Failed asset | Readable error and enabled retry | Unable to load the video. Check the file and try again. | PASS |",
        "| Restored fixture | Successful state after retry | Video loaded successfully. | PASS |",
        "| Unexpected JavaScript errors | None | None | PASS |",
        "",
        "## Evidence files",
        "",
        "- `request-error.png`",
        "- `recovered.png`",
        "",
      ];
      await fs.writeFile(
        path.join(evidenceDirectory, "results.md"),
        report.join("\n")
      );
      console.log("PASS: failed asset displays a recovery message");
      console.log("PASS: restored fixture recovers without page errors");
      console.log("All R55-T043 checks passed.");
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

async function assertStatus(page, expected) {
  await page.waitForFunction(
    (message) => document.querySelector("#load-status")?.textContent.trim() === message,
    expected
  );
  assert.equal(await page.getByRole("status").innerText(), expected);
}

await run();

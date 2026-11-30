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
    const targetUrl = `${baseUrl}/prompt-api-web-storage/index.html`;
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

    // Deterministic local LanguageModel stub tracking initialization and abort calls.
    await page.addInitScript(() => {
      window.__lmStats = {
        createCalls: 0,
        promptCalls: 0,
        abortEvents: 0,
      };
      window.LanguageModel = {
        availability: async () => "available",
        create: async () => {
          window.__lmStats.createCalls += 1;
          await new Promise((r) => setTimeout(r, 40));
          return {
            contextUsage: 42,
            contextWindow: 4096,
            prompt: async (text, { signal }) => {
              window.__lmStats.promptCalls += 1;
              const callId = window.__lmStats.promptCalls;
              return await new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  resolve(`Reply ${callId}: ${text}`);
                }, 60);
                signal?.addEventListener(
                  "abort",
                  () => {
                    window.__lmStats.abortEvents += 1;
                    clearTimeout(timer);
                    reject(signal.reason || "Aborted");
                  },
                  { once: true }
                );
              });
            },
          };
        },
      };
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

    // 1. Trigger focus twice while async initialization is pending, plus once after ready.
    await page.focus("#prompt-text");
    await page.evaluate(() => document.querySelector("#prompt-text").blur());
    await page.focus("#prompt-text");
    await page.waitForFunction(
      () =>
        document.querySelector(".prompt-output")?.textContent === "Session created." &&
        document.querySelector("#submit")?.disabled === false
    );
    await page.evaluate(() => document.querySelector("#prompt-text").blur());
    await page.focus("#prompt-text");

    const initStats = await page.evaluate(() => window.__lmStats);
    assert.equal(
      initStats.createCalls,
      1,
      `Expected single LanguageModel.create() call across repeated focus events, got ${initStats.createCalls}`
    );

    // 2. First submission succeeds and records exactly two history items (user + assistant).
    await page.fill("#prompt-text", "First prompt");
    await page.click("#submit");
    await page.waitForFunction(
      () => document.querySelector(".prompt-output")?.textContent === "Reply 1: First prompt"
    );

    const afterFirstSubmit = await page.evaluate(() => ({
      stats: window.__lmStats,
      history: JSON.parse(localStorage.getItem("promptHistory") || "[]"),
      submitDisabled: document.querySelector("#submit").disabled,
      abortDisabled: document.querySelector("#abort").disabled,
      deleteDisabled: document.querySelector("#delete-session").disabled,
    }));
    assert.equal(afterFirstSubmit.stats.promptCalls, 1);
    assert.equal(afterFirstSubmit.history.length, 2);
    assert.equal(afterFirstSubmit.submitDisabled, false);
    assert.equal(afterFirstSubmit.abortDisabled, true);
    assert.equal(afterFirstSubmit.deleteDisabled, false);

    // 3. Second submission is aborted; verify only a single abort event fires and controls recover.
    await page.fill("#prompt-text", "Second prompt");
    await page.click("#submit");
    await page.waitForFunction(() => document.querySelector("#abort")?.disabled === false);
    await page.click("#abort");
    await page.waitForFunction(
      () =>
        document.querySelector(".prompt-output .error")?.textContent ===
          "Query aborted by user." &&
        document.querySelector("#abort")?.disabled === true &&
        document.querySelector("#submit")?.disabled === false
    );

    const afterAbort = await page.evaluate(() => ({
      stats: window.__lmStats,
      history: JSON.parse(localStorage.getItem("promptHistory") || "[]"),
      errorNodes: document.querySelectorAll(".prompt-output .error").length,
    }));
    assert.equal(afterAbort.stats.abortEvents, 1, "Abort listener must not duplicate across submits");
    assert.equal(afterAbort.errorNodes, 1);
    assert.equal(afterAbort.history.length, 2);

    // 4. Third submission completes cleanly and appends one user/assistant pair.
    await page.fill("#prompt-text", "Third prompt");
    await page.click("#submit");
    await page.waitForFunction(
      () => document.querySelector(".prompt-output")?.textContent === "Reply 3: Third prompt"
    );

    const afterThirdSubmit = await page.evaluate(() => ({
      stats: window.__lmStats,
      history: JSON.parse(localStorage.getItem("promptHistory") || "[]"),
    }));
    assert.equal(afterThirdSubmit.stats.promptCalls, 3);
    assert.equal(afterThirdSubmit.history.length, 4);
    assert.equal(afterThirdSubmit.history[3].content, "Reply 3: Third prompt");

    // 5. Delete session clears localStorage and reloads cleanly with delete button disabled.
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      page.click("#delete-session"),
    ]);
    const afterDelete = await page.evaluate(() => ({
      stored: localStorage.getItem("promptHistory"),
      deleteDisabled: document.querySelector("#delete-session").disabled,
      submitDisabled: document.querySelector("#submit").disabled,
      abortDisabled: document.querySelector("#abort").disabled,
    }));
    assert.equal(afterDelete.stored, null);
    assert.equal(afterDelete.deleteDisabled, true);
    assert.equal(afterDelete.submitDisabled, true);
    assert.equal(afterDelete.abortDisabled, true);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors: ${consoleErrors.join("; ")}`
    );

    console.log("R55-T024 PASS:", {
      createCalls: initStats.createCalls,
      promptCalls: afterThirdSubmit.stats.promptCalls,
      abortEvents: afterAbort.stats.abortEvents,
      historyAfterThirdSubmit: afterThirdSubmit.history.length,
      storedAfterDelete: afterDelete.stored,
    });
  } finally {
    await context?.close();
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error("R55-T024 FAIL:", err);
  process.exitCode = 1;
});

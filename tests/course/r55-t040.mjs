import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORK_DIR = path.join(REPO_ROOT, "work", "R55-T040");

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

async function verifyStockMoving(page, baseUrl) {
  await page.goto(`${baseUrl}/interest-invokers/stock-moving/index.html`, { waitUntil: "domcontentloaded" });
  const firstBtn = page.locator(".keep button").first();
  await firstBtn.hover();

  await page.waitForFunction(
    () => /^Stock to move: \d+$/.test(document.querySelector("#button-tooltip")?.textContent?.trim() || ""),
    { timeout: 2500 },
  );

  const tooltipText = (await page.locator("#button-tooltip").textContent())?.trim() || "";
  const match = tooltipText.match(/^Stock to move: (\d+)$/);
  assert.ok(match, `Expected tooltip text 'Stock to move: <n>', got '${tooltipText}'`);
  const movedCount = Number(match[1]);
  assert.ok(movedCount >= 1, `Expected movedCount >= 1, got ${movedCount}`);

  await firstBtn.click();

  const afterClick = await page.evaluate(() => ({
    keepFirstStock: Number(document.querySelector(".keep button")?.getAttribute("data-stock") || "0"),
    sellFirstText: document.querySelector(".sell button")?.textContent?.trim() || "",
    sellFirstStock: Number(document.querySelector(".sell button")?.getAttribute("data-stock") || "0"),
  }));

  assert.equal(afterClick.keepFirstStock, 9 - movedCount);
  assert.equal(afterClick.sellFirstStock, movedCount);
  assert.match(afterClick.sellFirstText, /🥕 Carrots \(\d+\)/);

  return { tooltipText, movedCount, afterClick };
}

async function run() {
  const { server, baseUrl } = await startServer(REPO_ROOT);
  const browser = await chromium.launch();

  try {
    const pageErrors = [];
    const consoleErrors = [];

    // 1. Correct unmutated page
    const validCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const validPage = await validCtx.newPage();
    validPage.on("pageerror", (err) => pageErrors.push(`valid: ${err.message}`));
    validPage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`valid: ${msg.text()}`);
    });

    const validObservation = await verifyStockMoving(validPage, baseUrl);
    await validCtx.close();

    // 2. Deliberately mutated temporary fixture (broken 'interest' event binding)
    const mutatedCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const mutatedPage = await mutatedCtx.newPage();
    mutatedPage.on("pageerror", (err) => pageErrors.push(`mutated: ${err.message}`));
    mutatedPage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`mutated: ${msg.text()}`);
    });

    const originalJs = fs.readFileSync(
      path.join(REPO_ROOT, "interest-invokers", "stock-moving", "index.js"),
      "utf8",
    );
    const brokenJs = originalJs.replace(
      'btnTooltip.addEventListener("interest", incrementStock);',
      '// Deliberate mutation: removed interest listener',
    );
    assert.notEqual(brokenJs, originalJs, "Fixture mutation must modify index.js");

    await mutatedPage.route("**/interest-invokers/stock-moving/index.js", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: brokenJs,
      }),
    );

    let mutationFailureMessage = null;
    try {
      await verifyStockMoving(mutatedPage, baseUrl);
    } catch (err) {
      mutationFailureMessage = err.message;
    }
    await mutatedCtx.close();

    assert.ok(mutationFailureMessage, "Expected deliberate fixture mutation to fail verification");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);

    fs.mkdirSync(WORK_DIR, { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "course", "package.json"), "utf8"));
    const report = {
      task: "R55-T040",
      page: "interest-invokers/stock-moving/index.html",
      toolVersions: {
        node: process.version,
        playwright: pkg.dependencies.playwright,
        browser: browser.version(),
      },
      inputs: {
        mutation: "Removed btnTooltip.addEventListener('interest', incrementStock) in temporary route fixture",
      },
      expected: {
        validPagePasses: true,
        mutatedFixtureFails: true,
      },
      actual: {
        validObservation,
        mutationFailureMessage,
        pageErrors,
        consoleErrors,
      },
      passed: true,
    };
    fs.writeFileSync(path.join(WORK_DIR, "changed.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log("R55-T040 PASSED");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("R55-T040 FAILED:", err);
  process.exit(1);
});

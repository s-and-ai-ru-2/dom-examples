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

async function inspectFreshContext(browser, targetUrl, baseUrl) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
  });

  const externalRequests = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(baseUrl)) {
      return route.continue();
    }
    externalRequests.push(url);
    return route.abort();
  });

  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  try {
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

    const state = await page.evaluate(() => {
      const host = document.querySelector("#host");
      if (!host) return null;
      const root = host.shadowRoot;
      const span = root?.querySelector("span");
      const spanStyle = span ? getComputedStyle(span) : null;
      const hostRect = host.getBoundingClientRect();
      const spanRect = span ? span.getBoundingClientRect() : null;

      return {
        title: document.title,
        hostTag: host.tagName,
        lightChildCount: host.children.length,
        hasShadowRoot: Boolean(root),
        shadowMode: root?.mode ?? null,
        shadowHtml: root?.innerHTML.trim() ?? null,
        spanText: span?.textContent ?? null,
        hostRect: {
          x: hostRect.x,
          y: hostRect.y,
          width: hostRect.width,
          height: hostRect.height,
        },
        spanRect: spanRect
          ? {
              x: spanRect.x,
              y: spanRect.y,
              width: spanRect.width,
              height: spanRect.height,
            }
          : null,
        spanFontSize: spanStyle?.fontSize ?? null,
        spanDisplay: spanStyle?.display ?? null,
      };
    });

    assert.ok(state, "#host element must exist");
    assert.equal(state.title, "Declarative shadow DOM");
    assert.equal(state.hasShadowRoot, true, "#host must attach declarative shadowRoot");
    assert.equal(state.shadowMode, "open");
    assert.equal(
      state.lightChildCount,
      0,
      "Declarative <template shadowrootmode='open'> must upgrade into shadowRoot with no leftover template element"
    );
    assert.equal(state.spanText, "I'm in the shadow DOM");
    assert.equal(state.shadowHtml, "<span>I'm in the shadow DOM</span>");
    assert.ok(state.spanRect && state.spanRect.width > 0 && state.spanRect.height > 0);
    assert.deepEqual(
      externalRequests,
      [],
      `Unexpected external requests: ${externalRequests.join(", ")}`
    );
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors: ${consoleErrors.join("; ")}`
    );

    return state;
  } finally {
    await context.close();
  }
}

async function run() {
  const { server, baseUrl } = await startStaticServer(repoRoot);
  let browser;

  try {
    const targetUrl = `${baseUrl}/shadow-dom/shadowrootmode/simple.html`;
    await waitForServer(targetUrl);

    browser = await chromium.launch();
    const first = await inspectFreshContext(browser, targetUrl, baseUrl);
    const second = await inspectFreshContext(browser, targetUrl, baseUrl);

    assert.deepEqual(
      first,
      second,
      "Two fresh browser contexts must produce identical asserted DOM and layout state"
    );

    console.log("R55-T025 PASS:", {
      shadowMode: first.shadowMode,
      spanText: first.spanText,
      contextsMatch: true,
    });
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error("R55-T025 FAIL:", err);
  process.exitCode = 1;
});

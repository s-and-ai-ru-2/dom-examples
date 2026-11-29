import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const projectRoot = process.cwd();
const pagePath = path.join(
  projectRoot,
  "channel-messaging-multimessage",
  "index.html"
);
const evidenceDirectory = path.join(projectRoot, "work", "R55-T042");
const contentTypes = {
  ".css": "text/css; charset=utf-8",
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

  // Probe the actual route before starting the browser so server startup
  // failures produce a direct diagnostic rather than a navigation timeout.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch(`${baseURL}/channel-messaging-multimessage/index.html`);
      if (response.ok) return baseURL;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  throw new Error("The local example server did not become ready.");
}

async function inspectViewport(browser, baseURL, width) {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  try {
    // The external font is decorative; keeping it local makes this regression
    // deterministic and independent of network access.
    await page.route("**/fonts.googleapis.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" })
    );

    const response = await page.goto(
      `${baseURL}/channel-messaging-multimessage/index.html`,
      { waitUntil: "load" }
    );
    assert.equal(response.status(), 200, "The demo page should load");

    const iframe = page.locator("iframe");
    await iframe.waitFor({ state: "visible" });
    await iframe.contentFrame().locator("ul").waitFor({ state: "attached" });

    const initial = await page.evaluate(() => {
      const selectors = [
        "h1",
        "#message-output",
        "form",
        "label[for='message-input']",
        "#message-input",
        "button",
        "iframe",
      ];
      const elements = selectors.map((selector) => {
        const element = document.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return {
          selector,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          visible: rect.width > 0 && rect.height > 0,
        };
      });

      return {
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        initialOutput: document.querySelector("#message-output").textContent,
        elements,
      };
    });

    assert.equal(initial.viewportWidth, width, "The requested viewport should be active");
    assert.ok(
      initial.documentWidth <= width,
      `Document overflowed at ${width}px: scrollWidth=${initial.documentWidth}`
    );
    assert.equal(initial.initialOutput, "Message not yet sent");

    for (const element of initial.elements) {
      assert.ok(element.visible, `${element.selector} should be visible`);
      assert.ok(
        element.left >= 0 && element.right <= width,
        `${element.selector} should fit inside ${width}px: ${JSON.stringify(element)}`
      );
    }

    for (let index = 1; index < initial.elements.length; index += 1) {
      assert.ok(
        initial.elements[index - 1].top <= initial.elements[index].top,
        `${initial.elements[index - 1].selector} should appear before ${initial.elements[index].selector}`
      );
    }

    const framePage = iframe.contentFrame();
    const frameList = framePage.locator("ul");
    assert.equal(await frameList.locator("li").count(), 0);

    const sentMessages = ["R55-T042 responsive check", "second message"];
    const messageResults = [];
    for (const [index, message] of sentMessages.entries()) {
      await page.getByLabel("Send a message").fill(message);
      await page.getByRole("button", { name: "Send Message" }).click();

      const expectedReply = `Message received by IFrame: "${message}"`;
      await page.waitForFunction(
        (expected) =>
          document.querySelector("#message-output").textContent === expected,
        expectedReply
      );
      assert.equal(await page.getByLabel("Send a message").inputValue(), "");
      assert.equal(await frameList.locator("li").count(), index + 1);
      assert.equal(await frameList.locator("li").nth(index).innerText(), message);
      messageResults.push({
        input: message,
        expectedReply,
        actualReply: await page.locator("#message-output").innerText(),
      });
    }

    const frameWidth = await framePage
      .locator("html")
      .evaluate((element) => element.scrollWidth);
    assert.ok(
      frameWidth <= (await iframe.evaluate((element) => element.clientWidth)),
      `The iframe content should not overflow its viewport: scrollWidth=${frameWidth}`
    );
    assert.deepEqual(pageErrors, [], "The page should not throw JavaScript errors");

    await page.screenshot({
      path: path.join(evidenceDirectory, `layout-${width}x800.png`),
      fullPage: true,
    });

    return {
      viewport: `${width}x800`,
      documentWidth: initial.documentWidth,
      iframeContentWidth: frameWidth,
      elements: initial.elements,
      messages: messageResults,
      pageErrors,
    };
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
    const results = [];

    for (const width of [360, 1280]) {
      results.push(await inspectViewport(browser, baseURL, width));
      console.log(`PASS: ${width}×800 layout and message checks`);
    }

    const require = createRequire(import.meta.url);
    const playwrightVersion = require("playwright/package.json").version;
    const report = [
      "# R55-T042 — Responsive layout regression results",
      "",
      "## Environment",
      "",
      `- Node.js: ${process.version}`,
      `- Playwright: ${playwrightVersion}`,
      `- Chromium: ${browser.version()}`,
      "- Server: Node.js HTTP server in this test",
      "",
      "## Baseline before the change",
      "",
      "The original 480px iframe exceeded the page width. The prior manual check in the task conversation measured a 491px viewport and a 502px document scroll width (+11px). At the required 360px viewport the fixed iframe was also wider than the viewport. The form used percentage widths whose label, input, and inline whitespace could exceed its own narrow container.",
      "",
      "## Expected and actual results after the change",
      "",
      "| Check | Expected | Actual | Status |",
      "| --- | --- | --- | --- |",
      ...results.map(
        (result) =>
          `| ${result.viewport} document and controls | No horizontal overflow; all controls fit in order | document ${result.documentWidth}px; iframe content ${result.iframeContentWidth}px | PASS |`
      ),
      "| MessageChannel round trip | Parent receives reply; input clears; iframe lists both messages | Verified at both widths | PASS |",
      "| JavaScript errors | None | None | PASS |",
      "",
      "## Evidence files",
      "",
      "- `layout-360x800.png`",
      "- `layout-1280x800.png`",
      "",
    ];

    await fs.writeFile(
      path.join(evidenceDirectory, "results.md"),
      report.join("\n")
    );
    console.log("All R55-T042 checks passed.");
  } finally {
    if (browser) await browser.close();
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

await run();

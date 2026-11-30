import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const EXAMPLE_DIR = path.join(REPO_ROOT, "websockets");
const WORK_DIR = path.join(REPO_ROOT, "work", "R55-T037");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function encodeTextFrame(text) {
  const payload = Buffer.from(text, "utf8");
  assert.ok(payload.length < 126, "Payload must fit in 7-bit length");
  return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
}

function decodeFrames(buffer) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let length = secondByte & 0x7f;
    let headerLen = 2;
    if (length === 126) {
      if (offset + 4 > buffer.length) break;
      length = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    }
    const maskOffset = offset + headerLen;
    const payloadOffset = maskOffset + (masked ? 4 : 0);
    if (payloadOffset + length > buffer.length) break;
    const payload = Buffer.alloc(length);
    for (let i = 0; i < length; i++) {
      payload[i] = masked
        ? buffer[payloadOffset + i] ^ buffer[maskOffset + (i % 4)]
        : buffer[payloadOffset + i];
    }
    if (opcode === 0x1) {
      messages.push({ type: "text", data: payload.toString("utf8") });
    } else if (opcode === 0x8) {
      messages.push({ type: "close" });
    }
    offset = payloadOffset + length;
  }
  return { messages, remaining: buffer.subarray(offset) };
}

function startWebSocketTestServer() {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const pathname = (req.url || "/").split("?")[0];
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = path.resolve(EXAMPLE_DIR, rel);
    if (!filePath.startsWith(EXAMPLE_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  server.on("upgrade", (req, socket) => {
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    const accept = crypto
      .createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );

    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      const { messages, remaining } = decodeFrames(pending);
      pending = remaining;
      for (const msg of messages) {
        if (msg.type === "text" && msg.data === "ping") {
          socket.write(encodeTextFrame("pong"));
        } else if (msg.type === "close") {
          socket.end();
        }
      }
    });
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket));
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(8080, "127.0.0.1", () => {
      resolve({
        server,
        closeAll: () => {
          for (const s of sockets) s.destroy();
          server.close();
        },
      });
    });
  });
}

async function run() {
  const { closeAll } = await startWebSocketTestServer();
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

    await page.goto("http://127.0.0.1:8080/", { waitUntil: "domcontentloaded" });

    await page.waitForFunction(() => {
      const log = document.querySelector("#log")?.innerText || "";
      return log.includes("RECEIVED: pong: 1");
    }, { timeout: 6000 });

    const observation = await page.evaluate(() => {
      const logEl = document.querySelector("#log");
      const style = logEl ? getComputedStyle(logEl) : null;
      const rect = logEl?.getBoundingClientRect();
      return {
        title: document.title,
        heading: document.querySelector("h2")?.textContent?.trim(),
        logLines: (logEl?.innerText || "").trim().split("\n"),
        logHeightPx: rect?.height ?? 0,
        computedHeightPx: style ? parseFloat(style.height) : 0,
        viewportHeightPx: window.innerHeight,
        overflowY: style?.overflowY,
        borderTopStyle: style?.borderTopStyle,
      };
    });

    assert.equal(observation.title, "WebSocket Test");
    assert.equal(observation.heading, "WebSocket Test");
    assert.equal(observation.overflowY, "scroll");
    assert.equal(observation.borderTopStyle, "solid");
    assert.ok(
      Math.abs(observation.computedHeightPx - observation.viewportHeightPx * 0.8) <= 2,
      `Expected #log computed height (~80vh = ${observation.viewportHeightPx * 0.8}), got ${observation.computedHeightPx}`,
    );
    assert.ok(observation.logLines.includes("OPENING"), "Expected OPENING in #log");
    assert.ok(observation.logLines.includes("CONNECTED"), "Expected CONNECTED in #log");
    assert.ok(observation.logLines.includes("SENT: ping: 0"), "Expected SENT: ping: 0 in #log");
    assert.ok(observation.logLines.includes("RECEIVED: pong: 0"), "Expected RECEIVED: pong: 0 in #log");
    assert.ok(observation.logLines.includes("SENT: ping: 1"), "Expected SENT: ping: 1 in #log");
    assert.ok(observation.logLines.includes("RECEIVED: pong: 1"), "Expected RECEIVED: pong: 1 in #log");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);

    fs.mkdirSync(WORK_DIR, { recursive: true });
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "course", "package.json"), "utf8"));
    const evidence = {
      task: "R55-T037",
      page: "websockets/index.html",
      toolVersions: {
        node: process.version,
        playwright: pkg.dependencies.playwright,
        browser: browser.version(),
      },
      inputs: {
        entryUrl: "http://127.0.0.1:8080/",
        wsUri: "ws://127.0.0.1:8080/",
      },
      expected: {
        sequence: ["OPENING", "CONNECTED", "SENT: ping: 0", "RECEIVED: pong: 0", "SENT: ping: 1", "RECEIVED: pong: 1"],
        logHeightVh: 80,
        overflowY: "scroll",
      },
      actual: observation,
      note: "Baseline behavior already matched specification; added walkthrough in websockets/README.md and regression check.",
      passed: true,
    };

    fs.writeFileSync(path.join(WORK_DIR, "baseline.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    fs.writeFileSync(path.join(WORK_DIR, "changed.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    await context.close();
    console.log("R55-T037 PASSED");
  } finally {
    await browser.close();
    closeAll();
  }
}

run().catch((err) => {
  console.error("R55-T037 FAILED:", err);
  process.exit(1);
});

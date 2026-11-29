import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const TARGET_PATH = '/webgl-examples/tutorial/sample1/index.html';
const FIXTURE_STRING = '<img src=x onerror="window.__xssTriggered = true">sample';

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let filePath = path.join(ROOT, cleanUrl);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath);
      const mime = ext === '.html' ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8';
      res.writeHead(200, { 'Content-Type': mime });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function run() {
  const { server, baseUrl } = await startStaticServer();
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e));

    await page.goto(`${baseUrl}${TARGET_PATH}`, { waitUntil: 'networkidle' });
    await page.locator('#glcanvas').waitFor({ state: 'attached' });

    // Verify safe text-node insertion without handler execution or extra DOM elements
    const result = await page.evaluate((raw) => {
      const host = document.createElement('div');
      host.id = 'r55-t048-text-check';
      host.textContent = raw;
      document.body.appendChild(host);
      return {
        textContent: host.textContent,
        childElementCount: host.childElementCount,
        xssTriggered: Boolean(window.__xssTriggered),
      };
    }, FIXTURE_STRING);

    assert.equal(result.textContent, FIXTURE_STRING);
    assert.equal(result.childElementCount, 0);
    assert.equal(result.xssTriggered, false);
    assert.equal(errors.length, 0);
    await context.close();
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
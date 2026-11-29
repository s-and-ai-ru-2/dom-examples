import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const TARGET_PATH = '/canvas/chroma-keying/index.html';
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];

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
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: vp,
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e));

      await page.goto(`${baseUrl}${TARGET_PATH}`, { waitUntil: 'networkidle' });
      for (const selector of ['#video', '#c1', '#c2']) {
        const el = page.locator(selector);
        await el.waitFor({ state: 'attached' });
        const box = await el.boundingBox();
        assert.ok(box, `Expected bounding box for ${selector} at ${vp.width}x${vp.height}`);
      }

      // Keyboard focus check
      await page.keyboard.press('Tab');
      const activeInfo = await page.evaluate(() => {
        const active = document.activeElement;
        if (!active || active === document.body) return null;
        const style = getComputedStyle(active);
        return {
          tag: active.tagName,
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
        };
      });
      if (activeInfo) {
        assert.notEqual(activeInfo.outlineStyle, 'none');
      }
      assert.equal(errors.length, 0);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
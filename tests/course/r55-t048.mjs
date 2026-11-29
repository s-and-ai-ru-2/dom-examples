import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const repoRoot = process.cwd();
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const cleanPath = urlPath === '/' ? '/webgl-examples/tutorial/sample1/index.html' : urlPath;
  const filePath = path.resolve(repoRoot, `.${cleanPath}`);
  if (!filePath.startsWith(repoRoot) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

let browser;
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(`${baseUrl}/webgl-examples/tutorial/sample1/index.html`, { waitUntil: 'domcontentloaded' });
  const canvasBox = await page.locator('#glcanvas').boundingBox();
  assert.ok(canvasBox && canvasBox.width > 0 && canvasBox.height > 0, '#glcanvas should render with positive dimensions');

  const probeText = '<img src=x onerror="window.__r55t048Injected=true">';
  await page.evaluate((text) => {
    const holder = document.createElement('p');
    holder.id = 'r55-t048-probe';
    holder.textContent = text;
    document.body.appendChild(holder);
  }, probeText);

  const check = await page.evaluate((expectedText) => {
    const el = document.getElementById('r55-t048-probe');
    return {
      textContent: el?.textContent,
      injectedImgCount: document.querySelectorAll('#r55-t048-probe img').length,
      executedHandler: Boolean(window.__r55t048Injected),
    };
  }, probeText);

  assert.equal(check.textContent, probeText);
  assert.equal(check.injectedImgCount, 0);
  assert.equal(check.executedHandler, false);
  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

  fs.writeFileSync(
    path.join(repoRoot, 'work/R55-T048/result.json'),
    JSON.stringify({ task: 'R55-T048', probeText, canvasBox, check, nodeVersion: process.version }, null, 2)
  );
  console.log('R55-T048 check passed');
} finally {
  if (browser) await browser.close();
  server.close();
}

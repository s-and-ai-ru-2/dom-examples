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
};

const realHtml = fs.readFileSync(path.join(repoRoot, 'css-typed-arithmetic/index.html'), 'utf8');
const brokenHtml = realHtml.replace(/<a\b([^>]*)>/i, '<a$1 style="display:none;pointer-events:none">');
assert.notEqual(realHtml, brokenHtml, 'Expected an <a> tag in css-typed-arithmetic/index.html for temporary fixture test');

function startServer(overrideHtml = null) {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const cleanPath = urlPath === '/' ? '/css-typed-arithmetic/index.html' : urlPath;
    if (cleanPath === '/css-typed-arithmetic/index.html' && overrideHtml !== null) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(overrideHtml);
      return;
    }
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
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function inspectLink(browser, baseUrl, label) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(`${baseUrl}/css-typed-arithmetic/index.html`, { waitUntil: 'domcontentloaded' });
  const linkState = await page.evaluate(() => {
    const link = document.querySelector('a');
    if (!link) return { exists: false };
    const rect = link.getBoundingClientRect();
    const style = getComputedStyle(link);
    return {
      exists: true,
      href: link.getAttribute('href'),
      text: (link.textContent || '').trim(),
      visible: style.display !== 'none' && style.visibility !== 'hidden',
      pointerEvents: style.pointerEvents,
      box: { width: rect.width, height: rect.height },
    };
  });

  assert.equal(linkState.exists, true, `[${label}] Expected an <a> element on css-typed-arithmetic/index.html`);
  assert.ok(linkState.href && linkState.href.length > 0, `[${label}] Expected <a> to have an href`);
  assert.equal(linkState.visible, true, `[${label}] Expected <a> to be visible`);
  assert.notEqual(linkState.pointerEvents, 'none', `[${label}] Expected <a> pointer-events not to be none`);
  assert.ok(linkState.box.width > 0 && linkState.box.height > 0, `[${label}] Expected <a> to have positive dimensions`);
  assert.equal(pageErrors.length, 0, `[${label}] Unexpected page errors: ${pageErrors.join('; ')}`);

  await context.close();
  return linkState;
}

let browser;
let normalServer;
let brokenServer;
try {
  browser = await chromium.launch();
  normalServer = await startServer(null);
  const normalState = await inspectLink(browser, `http://127.0.0.1:${normalServer.address().port}`, 'baseline');

  brokenServer = await startServer(brokenHtml);
  let mutationCaught = false;
  let mutationError = null;
  try {
    await inspectLink(browser, `http://127.0.0.1:${brokenServer.address().port}`, 'mutated-fixture');
  } catch (err) {
    mutationCaught = true;
    mutationError = err.message;
  }

  assert.equal(mutationCaught, true, 'Expected temporary broken fixture to fail the <a> visibility/layout assertion');

  fs.writeFileSync(
    path.join(repoRoot, 'work/R55-T050/result.json'),
    JSON.stringify(
      {
        task: 'R55-T050',
        nodeVersion: process.version,
        normalState,
        mutationCaught,
        mutationError,
      },
      null,
      2
    )
  );
  console.log('R55-T050 check passed (baseline passed and broken fixture caught)');
} finally {
  if (browser) await browser.close();
  if (normalServer) normalServer.close();
  if (brokenServer) brokenServer.close();
}

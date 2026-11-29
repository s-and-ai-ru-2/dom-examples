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
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const cleanPath = urlPath === '/' ? '/canvas/chroma-keying/index.html' : urlPath;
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
  const viewports = [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'narrow', width: 480, height: 800 },
  ];
  const results = [];

  for (const vp of viewports) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${baseUrl}/canvas/chroma-keying/index.html`, { waitUntil: 'domcontentloaded' });

    const reducedMotionMatches = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    assert.equal(reducedMotionMatches, true, `Expected prefers-reduced-motion: reduce at ${vp.name}`);

    const layout = await page.evaluate(() => {
      const ids = ['video', 'c1', 'c2'];
      const boxes = {};
      for (const id of ids) {
        const el = document.getElementById(id);
        const rect = el ? el.getBoundingClientRect() : null;
        boxes[id] = rect
          ? { width: rect.width, height: rect.height, top: rect.top, left: rect.left }
          : null;
      }
      return {
        boxes,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        animationCount: document.getAnimations ? document.getAnimations().length : 0,
      };
    });

    assert.ok(layout.boxes.video && layout.boxes.video.width > 0 && layout.boxes.video.height > 0, '#video missing or zero-sized');
    assert.ok(layout.boxes.c1 && layout.boxes.c1.width > 0 && layout.boxes.c1.height > 0, '#c1 missing or zero-sized');
    assert.ok(layout.boxes.c2 && layout.boxes.c2.width > 0 && layout.boxes.c2.height > 0, '#c2 missing or zero-sized');
    assert.equal(layout.horizontalOverflow, false, `Unexpected horizontal overflow at ${vp.name}`);

    let focusedInfo = null;
    for (let step = 0; step < 10; step += 1) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) return null;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
        const hasBoxShadow = style.boxShadow !== 'none';
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id || null,
          rect: { width: rect.width, height: rect.height },
          hasOutline,
          hasBoxShadow,
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
        };
      });
      if (info && info.rect.width > 0 && info.rect.height > 0) {
        focusedInfo = info;
        break;
      }
    }

    assert.ok(focusedInfo, `Expected a focusable element via Tab at ${vp.name}`);
    assert.ok(
      focusedInfo.hasOutline || focusedInfo.hasBoxShadow,
      `Expected visible focus indicator on ${focusedInfo.tag} at ${vp.name}`
    );
    assert.equal(pageErrors.length, 0, `Unexpected page errors at ${vp.name}: ${pageErrors.join('; ')}`);

    results.push({ viewport: vp, reducedMotionMatches, layout, focusedInfo });
    await context.close();
  }

  fs.writeFileSync(
    path.join(repoRoot, 'work/R55-T049/result.json'),
    JSON.stringify({ task: 'R55-T049', nodeVersion: process.version, results }, null, 2)
  );
  console.log('R55-T049 check passed');
} finally {
  if (browser) await browser.close();
  server.close();
}

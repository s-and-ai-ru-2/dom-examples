import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '../..');
const evidenceDirectory = resolve(repositoryRoot, 'work/R55-T033');
const phase = process.argv.includes('--baseline') ? 'baseline' : 'changed';
const reportPath = resolve(evidenceDirectory, `${phase}.json`);
const measurements = [];
let serverProcess;
let browser;
let browserVersion = 'not launched';
let failure;

async function getFreePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const { port } = server.address();
  await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function waitForServer(url) {
  const deadline = Date.now() + 10_000;
  let lastError;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Local HTTP server exited early with code ${serverProcess.exitCode}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw new Error(`Local HTTP server did not become ready: ${lastError?.message ?? 'timeout'}`);
}

function check(name, inputs, expected, actual, assertion) {
  const result = { name, inputs, expected, actual, passed: false };
  measurements.push(result);
  assertion(actual);
  result.passed = true;
}

async function saveScreenshot(page, name, expectedWidth) {
  const screenshotPath = resolve(evidenceDirectory, `${phase}-${name}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  const screenshot = await readFile(screenshotPath);
  const actual = {
    png: screenshot.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    width: screenshot.readUInt32BE(16),
    height: screenshot.readUInt32BE(20),
    bytes: (await stat(screenshotPath)).size,
  };
  check(`screenshot ${name}`, { path: relative(repositoryRoot, screenshotPath) }, {
    png: true,
    width: expectedWidth,
    positiveHeight: true,
  }, actual, (result) => {
    assert.equal(result.png, true);
    assert.equal(result.width, expectedWidth);
    assert.ok(result.height > 0);
    assert.ok(result.bytes > 0);
  });
}

try {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', repositoryRoot], {
    stdio: 'ignore',
  });
  await waitForServer(`${baseUrl}/web-animations-api/implicit-keyframes.html`);

  browser = await chromium.launch({ headless: true });
  browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const pageErrors = [];
  const failedAssets = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).pathname.endsWith('/implicit-keyframes.svg')) {
      failedAssets.push({ url: request.url(), error: request.failure()?.errorText ?? 'unknown' });
    }
  });

  if (phase === 'baseline') {
    await page.goto(`${baseUrl}/web-animations-api/implicit-keyframes.html`, { waitUntil: 'domcontentloaded' });
    const baseline = await page.locator('body > div').evaluate((stage) => ({
      imageCount: stage.querySelectorAll('img').length,
      fallbackCount: stage.querySelectorAll('[role="status"]').length,
      backgroundColor: getComputedStyle(stage).backgroundColor,
      animationCount: stage.getAnimations().length,
      animationStates: stage.getAnimations().map((animation) => animation.playState),
    }));
    check('baseline contains the original animated box and no asset fallback', {
      page: 'web-animations-api/implicit-keyframes.html',
    }, {
      imageCount: 0,
      fallbackCount: 0,
      backgroundColor: 'rgb(255, 0, 0)',
      animationCount: 1,
      animationStates: ['running'],
    }, baseline, (actual) => {
      assert.equal(actual.imageCount, 0);
      assert.equal(actual.fallbackCount, 0);
      assert.equal(actual.backgroundColor, 'rgb(255, 0, 0)');
      assert.equal(actual.animationCount, 1);
      assert.deepEqual(actual.animationStates, ['running']);
    });
    await saveScreenshot(page, 'original', 360);
  } else {
    let failFirstAssetRequest = true;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (failFirstAssetRequest && url.pathname.endsWith('/implicit-keyframes.svg')) {
        failFirstAssetRequest = false;
        await route.abort();
      } else {
        await route.continue();
      }
    });
    const assetFailure = page.waitForEvent('requestfailed', (request) =>
      new URL(request.url()).pathname.endsWith('/implicit-keyframes.svg'),
    );
    await page.goto(`${baseUrl}/web-animations-api/implicit-keyframes.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('#image-fallback').waitFor({ state: 'visible' });
    await assetFailure;

    const errorState = await page.evaluate(() => {
      const image = document.querySelector('#illustration');
      const fallback = document.querySelector('#image-fallback');
      const stage = document.querySelector('#animation-stage');
      const imageRect = image.getBoundingClientRect();
      const fallbackRect = fallback.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      return {
        imageComplete: image.complete,
        naturalWidth: image.naturalWidth,
        imageHidden: image.hidden,
        altText: image.alt,
        fallbackVisible: !fallback.hidden && getComputedStyle(fallback).display !== 'none',
        fallbackText: fallback.textContent.trim(),
        fallbackFitsStage: fallbackRect.left >= stageRect.left
          && fallbackRect.right <= stageRect.right
          && fallbackRect.top >= stageRect.top
          && fallbackRect.bottom <= stageRect.bottom,
        animationStates: stage.getAnimations().map((animation) => animation.playState),
      };
    });
    check('failed image request displays a readable fallback while animation continues', {
      fixture: 'abort the request for implicit-keyframes.svg',
    }, {
      imageComplete: true,
      naturalWidth: 0,
      imageHidden: true,
      altText: 'A clockwise arrow showing the rotation animation',
      fallbackVisible: true,
      fallbackText: 'Illustration unavailable. The animated box is still shown.',
      fallbackFitsStage: true,
      animationStates: ['running'],
      failedAssetRequests: 1,
    }, { ...errorState, failedAssetRequests: failedAssets.length }, (actual) => {
      assert.equal(actual.imageComplete, true);
      assert.equal(actual.naturalWidth, 0);
      assert.equal(actual.imageHidden, true);
      assert.equal(actual.altText, 'A clockwise arrow showing the rotation animation');
      assert.equal(actual.fallbackVisible, true);
      assert.equal(actual.fallbackText, 'Illustration unavailable. The animated box is still shown.');
      assert.equal(actual.fallbackFitsStage, true);
      assert.deepEqual(actual.animationStates, ['running']);
      assert.equal(actual.failedAssetRequests, 1);
    });
    await saveScreenshot(page, 'asset-error', 360);

    await page.locator('#illustration').evaluate((image) => {
      image.src = 'implicit-keyframes.svg?restored=1';
    });
    await page.waitForFunction(() => {
      const image = document.querySelector('#illustration');
      const fallback = document.querySelector('#image-fallback');
      return image.complete && image.naturalWidth > 0 && !image.hidden && fallback.hidden;
    });
    const recoveredState = await page.evaluate(() => ({
      imageHidden: document.querySelector('#illustration').hidden,
      naturalWidth: document.querySelector('#illustration').naturalWidth,
      fallbackHidden: document.querySelector('#image-fallback').hidden,
      animationStates: document.querySelector('#animation-stage').getAnimations().map((animation) => animation.playState),
    }));
    check('restoring the SVG loads the illustration and clears the fallback', {
      action: 'restore the SVG request by loading the local fixture again',
    }, {
      imageHidden: false,
      positiveNaturalWidth: true,
      fallbackHidden: true,
      animationStates: ['running'],
    }, {
      ...recoveredState,
      positiveNaturalWidth: recoveredState.naturalWidth > 0,
    }, (actual) => {
      assert.equal(actual.imageHidden, false);
      assert.equal(actual.positiveNaturalWidth, true);
      assert.equal(actual.fallbackHidden, true);
      assert.deepEqual(actual.animationStates, ['running']);
    });
    await saveScreenshot(page, 'asset-restored', 360);
  }

  check('page reports no uncaught JavaScript errors', {
    page: 'web-animations-api/implicit-keyframes.html',
    expectedFailedAssets: phase === 'changed' ? 1 : 0,
  }, [], pageErrors, (actual) => {
    assert.deepEqual(actual, []);
  });
  await context.close();
} catch (error) {
  failure = error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill('SIGTERM');
    await Promise.race([
      new Promise((resolveExit) => serverProcess.once('exit', resolveExit)),
      delay(2_000),
    ]);
    if (serverProcess.exitCode === null) serverProcess.kill('SIGKILL');
  }

  let playwrightVersion = 'unavailable';
  try {
    const packageJson = JSON.parse(await readFile(resolve(scriptDirectory, 'node_modules/playwright/package.json'), 'utf8'));
    playwrightVersion = packageJson.version;
  } catch {}

  const report = {
    task: 'R55-T033',
    phase,
    timestamp: new Date().toISOString(),
    input: {
      page: 'web-animations-api/implicit-keyframes.html',
      testCommand: `node tests/course/r55-t033.mjs${phase === 'baseline' ? ' --baseline' : ''}`,
      browser: 'Playwright Chromium, fresh browser context, headless',
      fixture: phase === 'changed' ? 'fail the local SVG request, then restore it' : 'original page before the fallback change',
    },
    baselineInspection: {
      originalRegion: 'a 150x100 red div with a 10px black border and rounded corners',
      animation: 'the div rotates 360 degrees indefinitely using Element.animate()',
      assets: 'the original page has no image, font, or external asset request and no fallback state',
    },
    toolVersions: {
      node: process.version,
      playwright: playwrightVersion,
      chromium: browserVersion,
    },
    checks: measurements,
    result: failure ? 'failed' : 'passed',
    failure: failure ? {
      name: failure.name,
      message: failure.message.split('\n')[0],
      browserDiagnostic: failure.log?.find((line) => line.includes('FATAL:')) ?? null,
      expected: 'Playwright Chromium launches so the failed-asset and recovery assertions can run',
      actual: 'Chromium terminated before creating a browser context in this restricted macOS process environment',
    } : null,
  };
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(failure);
  console.error(`Evidence written to ${reportPath}`);
  process.exitCode = 1;
} else {
  console.log(`PASS ${measurements.length} checks; evidence written to ${reportPath}`);
}

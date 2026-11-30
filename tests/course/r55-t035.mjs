import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '../..');
const exampleDirectory = resolve(repositoryRoot, 'canvas/chroma-keying');
const evidenceDirectory = resolve(repositoryRoot, 'work/R55-T035');
const phase = process.argv.includes('--baseline') ? 'baseline' : 'changed';
const reportPath = resolve(evidenceDirectory, `${phase}.json`);
const viewport = { width: 800, height: 600 };
const fixturePixels = [
  101, 101, 42, 255, // Match: all three strict thresholds pass.
  100, 255, 0, 255,  // Keep: red equals, rather than exceeds, 100.
  255, 100, 0, 255,  // Keep: green equals, rather than exceeds, 100.
  255, 255, 43, 255, // Keep: blue equals, rather than stays below, 43.
];
const checks = [];
let failure;
let serverProcess;
let browser;
let browserVersion = 'not launched';
let fixtureHashes = { video: null, image: null };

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

function record(name, inputs, expected, actual, assertion) {
  const check = { name, inputs, expected, actual, status: 'observed' };
  checks.push(check);
  assertion(actual);
  check.status = 'passed';
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function inspectFreshContext(baseUrl, fixtures) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const pageErrors = [];
  const unexpectedRequests = [];
  const fixtureRequests = [];
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await context.route('**/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== new URL(baseUrl).origin) {
      unexpectedRequests.push(requestUrl.href);
      await route.abort();
      return;
    }

    if (requestUrl.pathname.endsWith('/media/foo.png')) {
      fixtureRequests.push(requestUrl.pathname);
      await route.fulfill({ status: 200, contentType: 'image/png', body: fixtures.image });
      return;
    }
    if (requestUrl.pathname.endsWith('/media/video.mp4')) {
      fixtureRequests.push(requestUrl.pathname);
      await route.fulfill({ status: 200, contentType: 'video/mp4', body: fixtures.video });
      return;
    }
    await route.continue();
  });

  await context.addInitScript(() => {
    const sourcePixels = [
      101, 101, 42, 255,
      100, 255, 0, 255,
      255, 100, 0, 255,
      255, 255, 43, 255,
    ];
    const canvasContexts = {};
    const queuedTimers = [];
    const state = { paused: false };
    const originalGetContext = HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type !== '2d') return originalGetContext.call(this, type, ...args);
      if (canvasContexts[this.id]) return canvasContexts[this.id];
      const context = {
        drawCalls: [],
        getImageDataCalls: [],
        putImageDataCalls: [],
        drawImage(...drawArgs) {
          this.drawCalls.push({
            sourceTag: drawArgs[0]?.tagName ?? null,
            args: drawArgs.slice(1),
          });
        },
        getImageData(...imageArgs) {
          this.getImageDataCalls.push(imageArgs);
          return { data: new Uint8ClampedArray(sourcePixels), width: 2, height: 2 };
        },
        putImageData(imageData, ...imageArgs) {
          this.putImageDataCalls.push({
            args: imageArgs,
            pixels: Array.from(imageData.data),
          });
        },
      };
      canvasContexts[this.id] = context;
      return context;
    };

    window.setTimeout = (callback, milliseconds, ...args) => {
      if (milliseconds === 0) {
        queuedTimers.push(() => callback(...args));
        return queuedTimers.length;
      }
      return 0;
    };

    window.__r55Fixture = {
      canvasContexts,
      queuedTimers,
      startOneFrame() {
        const video = document.getElementById('video');
        Object.defineProperties(video, {
          paused: { configurable: true, get: () => state.paused },
          ended: { configurable: true, get: () => false },
          videoWidth: { configurable: true, get: () => 4 },
          videoHeight: { configurable: true, get: () => 4 },
        });
        video.dispatchEvent(new Event('play'));
        state.paused = true;
        while (queuedTimers.length > 0) queuedTimers.shift()();
      },
      snapshot() {
        return {
          videoCount: document.querySelectorAll('#video').length,
          canvasCount: document.querySelectorAll('canvas').length,
          canvasIds: Array.from(document.querySelectorAll('canvas'), (canvas) => canvas.id),
          videoControls: document.getElementById('video').controls,
          canvasSizes: Array.from(document.querySelectorAll('canvas'), (canvas) => ({
            id: canvas.id,
            width: canvas.width,
            height: canvas.height,
            rectWidth: canvas.getBoundingClientRect().width,
            rectHeight: canvas.getBoundingClientRect().height,
          })),
          bodyBackground: getComputedStyle(document.body).backgroundColor,
          bodyColor: getComputedStyle(document.body).color,
          chromaBackgroundPath: new URL(
            getComputedStyle(document.getElementById('c2')).backgroundImage.slice(5, -2),
          ).pathname,
          drawCalls: canvasContexts.c1?.drawCalls ?? [],
          readCalls: canvasContexts.c1?.getImageDataCalls ?? [],
          outputCalls: canvasContexts.c2?.putImageDataCalls ?? [],
          queuedTimers: queuedTimers.length,
        };
      },
    };
  });

  await page.goto(`${baseUrl}/canvas/chroma-keying/`, { waitUntil: 'load' });
  await page.evaluate(() => window.__r55Fixture.startOneFrame());
  const actual = await page.evaluate(() => window.__r55Fixture.snapshot());
  const result = {
    ...actual,
    pageErrors,
    unexpectedRequests,
    fixtureRequests: fixtureRequests.sort(),
  };
  await context.close();
  return result;
}

test('chroma key output is deterministic across two fresh browser contexts', async () => {
  try {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const image = await readFile(resolve(exampleDirectory, 'media/foo.png'));
    const video = await readFile(resolve(exampleDirectory, 'media/video.mp4'));
    fixtureHashes = { video: sha256(video), image: sha256(image) };
    serverProcess = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', repositoryRoot], {
      stdio: 'ignore',
    });
    await waitForServer(`${baseUrl}/canvas/chroma-keying/`);

    browser = await chromium.launch({ headless: true });
    browserVersion = browser.version();
    const first = await inspectFreshContext(baseUrl, { image, video });
    const second = await inspectFreshContext(baseUrl, { image, video });
    const expectedAlpha = [0, 255, 255, 255];
    const expected = {
      videoCount: 1,
      canvasCount: 2,
      canvasIds: ['c1', 'c2'],
      videoControls: true,
      canvasSizes: [
        { id: 'c1', width: 160, height: 96, rectWidth: 160, rectHeight: 96 },
        { id: 'c2', width: 160, height: 96, rectWidth: 160, rectHeight: 96 },
      ],
      bodyBackground: 'rgb(0, 0, 0)',
      bodyColor: 'rgb(204, 204, 204)',
      chromaBackgroundPath: '/canvas/chroma-keying/media/foo.png',
    };

    record('rendered DOM and computed canvas layout', {
      viewport,
      action: 'load the real example in each fresh context',
    }, expected, {
      videoCount: first.videoCount,
      canvasCount: first.canvasCount,
      canvasIds: first.canvasIds,
      videoControls: first.videoControls,
      canvasSizes: first.canvasSizes,
      bodyBackground: first.bodyBackground,
      bodyColor: first.bodyColor,
      chromaBackgroundPath: first.chromaBackgroundPath,
    }, (actual) => {
      assert.equal(actual.videoCount, expected.videoCount);
      assert.equal(actual.canvasCount, expected.canvasCount);
      assert.deepEqual(actual.canvasIds, expected.canvasIds);
      assert.equal(actual.videoControls, true);
      assert.deepEqual(actual.canvasSizes, expected.canvasSizes);
      assert.equal(actual.bodyBackground, expected.bodyBackground);
      assert.equal(actual.bodyColor, expected.bodyColor);
      assert.equal(actual.chromaBackgroundPath, expected.chromaBackgroundPath);
    });

    for (const [contextNumber, actual] of [[1, first], [2, second]]) {
      record(`video frame processing in fresh context ${contextNumber}`, {
        sourcePixels: fixturePixels,
        action: 'dispatch one play event and flush the queued zero-delay callback after pausing',
      }, {
        drawCalls: [{ sourceTag: 'VIDEO', args: [0, 0, 2, 2] }],
        readCalls: [[0, 0, 2, 2]],
        outputAlpha: expectedAlpha,
        queuedTimers: 0,
        pageErrors: [],
        unexpectedRequests: [],
      }, {
        drawCalls: actual.drawCalls,
        readCalls: actual.readCalls,
        outputAlpha: actual.outputCalls[0]?.pixels.filter((_, index) => index % 4 === 3) ?? [],
        queuedTimers: actual.queuedTimers,
        pageErrors: actual.pageErrors,
        unexpectedRequests: actual.unexpectedRequests,
      }, (observed) => {
        assert.deepEqual(observed.drawCalls, [{ sourceTag: 'VIDEO', args: [0, 0, 2, 2] }]);
        assert.deepEqual(observed.readCalls, [[0, 0, 2, 2]]);
        assert.deepEqual(observed.outputAlpha, expectedAlpha);
        assert.equal(observed.queuedTimers, 0);
        assert.deepEqual(observed.pageErrors, []);
        assert.deepEqual(observed.unexpectedRequests, []);
      });
    }

    record('fresh contexts produce identical deterministic states', {
      comparison: 'two isolated contexts with the same viewport and local fixtures',
    }, { identicalFreshContextSnapshots: true }, {
      identicalFreshContextSnapshots: JSON.stringify(first) === JSON.stringify(second),
    }, (actual) => assert.equal(actual.identicalFreshContextSnapshots, true));
  } catch (error) {
    failure = error;
    throw error;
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
      task: 'R55-T035',
      phase,
      timestamp: new Date().toISOString(),
      input: {
        page: 'canvas/chroma-keying/index.html',
        command: `node tests/course/r55-t035.mjs${phase === 'baseline' ? ' --baseline' : ''}`,
        viewport,
        fixturePixels,
        fixtures: {
          video: 'canvas/chroma-keying/media/video.mp4',
          videoSha256: fixtureHashes.video,
          image: 'canvas/chroma-keying/media/foo.png',
          imageSha256: fixtureHashes.image,
        },
        harness: 'fresh browser contexts; local media/image files; stubbed video dimensions, canvas pixels, and zero-delay timer queue',
      },
      baselineInspection: {
        behavior: 'processor draws a half-size frame, removes alpha for pixels with red and green over 100 and blue under 43, then writes the result to c2',
        sources: 'the page references only repository-local media/video.mp4 and media/foo.png',
      },
      toolVersions: {
        node: process.version,
        playwright: playwrightVersion,
        chromium: browserVersion,
      },
      checks,
      testCount: 1,
      result: failure ? 'failed' : phase === 'baseline' ? 'baseline-captured' : 'passed',
      failure: failure ? {
        name: failure.name,
        message: failure.message.split('\n')[0],
        browserDiagnostic: failure.log?.find((line) => line.includes('FATAL:')) ?? null,
        expected: 'Chromium launches, then both fresh contexts render the expected canvas state and produce alpha values [0, 255, 255, 255]',
        actual: failure.log?.some((line) => line.includes('bootstrap_check_in'))
          ? 'Chromium exited before a browser context could be created because the host denied macOS bootstrap_check_in'
          : failure.message.split('\n')[0],
      } : null,
    };
    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
});

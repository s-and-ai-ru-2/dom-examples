import assert from 'node:assert/strict';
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
const evidenceDirectory = resolve(repositoryRoot, 'work/R55-T034');
const phase = process.argv.includes('--baseline') ? 'baseline' : 'changed';
const reportPath = resolve(evidenceDirectory, `${phase}.json`);
const checks = [];
let failure;
let serverProcess;
let browser;
let browserVersion = 'not launched';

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
  if (phase === 'baseline') return;
  assertion(actual);
  check.status = 'passed';
}

async function takeSnapshot(page) {
  return page.evaluate(() => window.__r55Harness.snapshot());
}

test('repeated initialization and interaction stay idempotent and clean up lifecycle handlers', async () => {
  try {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    serverProcess = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', repositoryRoot], {
      stdio: 'ignore',
    });
    await waitForServer(`${baseUrl}/window-management-api/`);

    browser = await chromium.launch({ headless: true });
    browserVersion = browser.version();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await context.addInitScript(() => {
      const trackedIntervals = new Set();
      const beforeUnloadListeners = new Set();
      const screenschangeListeners = new Set();
      const originalSetInterval = window.setInterval.bind(window);
      const originalClearInterval = window.clearInterval.bind(window);
      const originalAddEventListener = window.addEventListener.bind(window);
      const originalRemoveEventListener = window.removeEventListener.bind(window);
      const windows = [];
      const openCalls = [];
      let getScreenDetailsCalls = 0;

      const screenDetails = {
        screens: [{ availWidth: 1000, availHeight: 800, availLeft: 0, availTop: 0 }],
        addEventListener(type, listener) {
          if (type === 'screenschange') screenschangeListeners.add(listener);
        },
        removeEventListener(type, listener) {
          if (type === 'screenschange') screenschangeListeners.delete(listener);
        },
      };

      window.setInterval = (callback, milliseconds, ...args) => {
        const timerId = originalSetInterval(callback, milliseconds, ...args);
        if (milliseconds === 250) trackedIntervals.add(timerId);
        return timerId;
      };
      window.clearInterval = (timerId) => {
        trackedIntervals.delete(timerId);
        return originalClearInterval(timerId);
      };
      window.addEventListener = (type, listener, options) => {
        if (type === 'beforeunload') beforeUnloadListeners.add(listener);
        return originalAddEventListener(type, listener, options);
      };
      window.removeEventListener = (type, listener, options) => {
        if (type === 'beforeunload') beforeUnloadListeners.delete(listener);
        return originalRemoveEventListener(type, listener, options);
      };
      window.open = (...args) => {
        openCalls.push(args);
        const mockWindow = {
          closed: false,
          close() {
            this.closed = true;
          },
        };
        windows.push(mockWindow);
        return mockWindow;
      };

      Object.defineProperty(window, 'getScreenDetails', {
        configurable: true,
        value: async () => {
          getScreenDetailsCalls += 1;
          return screenDetails;
        },
      });

      window.__r55Harness = {
        snapshot() {
          return {
            getScreenDetailsCalls,
            openCalls: openCalls.length,
            activeIntervals: trackedIntervals.size,
            beforeUnloadListeners: beforeUnloadListeners.size,
            screenschangeListeners: screenschangeListeners.size,
            buttons: document.querySelectorAll('section button').length,
            lists: document.querySelectorAll('section ul').length,
            popovers: document.querySelectorAll('#block-warning').length,
            allMockWindowsClosed: windows.every((mockWindow) => mockWindow.closed),
            mockWindows: windows.length,
          };
        },
        closeOneWindow() {
          if (windows[0]) windows[0].closed = true;
        },
        closeEveryWindow() {
          windows.forEach((mockWindow) => mockWindow.close());
        },
        forceCleanup() {
          windows.forEach((mockWindow) => mockWindow.close());
          for (const timerId of trackedIntervals) originalClearInterval(timerId);
          trackedIntervals.clear();
          for (const listener of beforeUnloadListeners) originalRemoveEventListener('beforeunload', listener);
          beforeUnloadListeners.clear();
          for (const listener of screenschangeListeners) screenDetails.removeEventListener('screenschange', listener);
        },
      };
    });

    await page.goto(`${baseUrl}/window-management-api/`, { waitUntil: 'domcontentloaded' });
    await page.locator('section button').waitFor();
    const initial = await takeSnapshot(page);
    record('initial supported-browser UI', { action: 'load page with stubbed getScreenDetails' }, {
      buttons: 1,
      popovers: 1,
      lists: 0,
      activeIntervals: 0,
    }, initial, (actual) => {
      assert.equal(actual.buttons, 1);
      assert.equal(actual.popovers, 1);
      assert.equal(actual.lists, 0);
      assert.equal(actual.activeIntervals, 0);
    });

    await page.addScriptTag({ url: `${baseUrl}/window-management-api/index.js?repeat=1` });
    await page.addScriptTag({ url: `${baseUrl}/window-management-api/index.js?repeat=2` });
    await delay(50);
    const afterReinitialization = {
      ...(await takeSnapshot(page)),
      pageErrors: [...pageErrors],
    };
    record('two repeated script initializations add no duplicate nodes or errors', {
      action: 'inject index.js two additional times in the same document',
    }, {
      buttons: 1,
      popovers: 1,
      lists: 0,
      pageErrors: [],
    }, afterReinitialization, (actual) => {
      assert.equal(actual.buttons, 1);
      assert.equal(actual.popovers, 1);
      assert.equal(actual.lists, 0);
      assert.deepEqual(actual.pageErrors, []);
    });

    const button = page.locator('section button');
    await button.click();
    await page.waitForFunction(() => window.__r55Harness.snapshot().openCalls === 4);
    await button.click();
    await delay(50);
    const afterDoubleClick = await takeSnapshot(page);
    record('repeated clicks do not duplicate windows, timers, or listeners', {
      action: 'click Open learning environment twice while windows are open',
    }, {
      getScreenDetailsCalls: 1,
      openCalls: 4,
      activeIntervals: 1,
      beforeUnloadListeners: 1,
      screenschangeListeners: 1,
    }, afterDoubleClick, (actual) => {
      assert.equal(actual.getScreenDetailsCalls, 1);
      assert.equal(actual.openCalls, 4);
      assert.equal(actual.activeIntervals, 1);
      assert.equal(actual.beforeUnloadListeners, 1);
      assert.equal(actual.screenschangeListeners, 1);
    });

    await page.evaluate(() => window.__r55Harness.closeOneWindow());
    if (phase === 'changed') {
      await page.waitForFunction(() => {
        const state = window.__r55Harness.snapshot();
        return state.activeIntervals === 0 && state.beforeUnloadListeners === 0 && state.screenschangeListeners === 0;
      });
    } else {
      await delay(350);
    }
    const afterFirstCleanup = await takeSnapshot(page);
    record('closing an opened window cleans its interval and event listeners', {
      action: 'mark one mock popup closed and allow the 250ms close monitor to run',
    }, {
      allMockWindowsClosed: true,
      activeIntervals: 0,
      beforeUnloadListeners: 0,
      screenschangeListeners: 0,
    }, afterFirstCleanup, (actual) => {
      assert.equal(actual.allMockWindowsClosed, true);
      assert.equal(actual.activeIntervals, 0);
      assert.equal(actual.beforeUnloadListeners, 0);
      assert.equal(actual.screenschangeListeners, 0);
    });

    await button.click();
    await page.waitForFunction(() => window.__r55Harness.snapshot().openCalls === 8);
    await button.click();
    await delay(50);
    const afterSecondCycle = await takeSnapshot(page);
    record('a later interaction installs exactly one new lifecycle set', {
      action: 'click twice again after the first popup set has closed',
    }, {
      getScreenDetailsCalls: 2,
      openCalls: 8,
      activeIntervals: 1,
      beforeUnloadListeners: 1,
      screenschangeListeners: 1,
    }, afterSecondCycle, (actual) => {
      assert.equal(actual.getScreenDetailsCalls, 2);
      assert.equal(actual.openCalls, 8);
      assert.equal(actual.activeIntervals, 1);
      assert.equal(actual.beforeUnloadListeners, 1);
      assert.equal(actual.screenschangeListeners, 1);
    });

    await page.evaluate(() => window.__r55Harness.closeOneWindow());
    if (phase === 'changed') {
      await page.waitForFunction(() => {
        const state = window.__r55Harness.snapshot();
        return state.activeIntervals === 0 && state.beforeUnloadListeners === 0 && state.screenschangeListeners === 0;
      });
    } else {
      await delay(350);
    }
    const finalState = {
      ...(await takeSnapshot(page)),
      pageErrors: [...pageErrors],
    };
    record('final cleanup leaves no test-created timers, listeners, or uncaught errors', {
      action: 'close a popup and wait for lifecycle cleanup',
    }, {
      allMockWindowsClosed: true,
      activeIntervals: 0,
      beforeUnloadListeners: 0,
      screenschangeListeners: 0,
      pageErrors: [],
    }, finalState, (actual) => {
      assert.equal(actual.allMockWindowsClosed, true);
      assert.equal(actual.activeIntervals, 0);
      assert.equal(actual.beforeUnloadListeners, 0);
      assert.equal(actual.screenschangeListeners, 0);
      assert.deepEqual(actual.pageErrors, []);
    });

    await page.evaluate(() => window.__r55Harness.forceCleanup());
    await context.close();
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
      task: 'R55-T034',
      phase,
      timestamp: new Date().toISOString(),
      input: {
        page: 'window-management-api/index.html',
        command: `node tests/course/r55-t034.mjs${phase === 'baseline' ? ' --baseline' : ''}`,
        harness: 'stubbed getScreenDetails and popup windows; real page script and local server',
      },
      baselineInspection: {
        behavior: 'the page creates one button and popover on load; each openWindows call adds a 250ms interval and anonymous beforeunload/screenschange listeners',
        repeatedInitialization: 're-executing the classic script redeclares top-level lexical bindings and raises a SyntaxError',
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
        expected: 'Playwright Chromium launches so repeated initialization and cleanup checks can run',
        actual: failure.log?.some((line) => line.includes('bootstrap_check_in'))
          ? 'Chromium launch was blocked before browser context creation by the host macOS bootstrap_check_in permission'
          : failure.message.split('\n')[0],
      } : null,
    };
    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
});

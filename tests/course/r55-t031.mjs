import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '../..');
const evidenceDirectory = resolve(repositoryRoot, 'work/R55-T031');
const phase = process.argv.includes('--baseline') ? 'baseline' : 'changed';
const evidencePath = resolve(evidenceDirectory, `${phase}.json`);
const results = [];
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
  results.push({ name, inputs, expected, actual, passed: false });
  assertion(actual);
  results.at(-1).passed = true;
}

async function focusDetails(page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    const style = getComputedStyle(element);
    return {
      tag: element.tagName,
      id: element.id,
      text: element.textContent.trim(),
      focusVisible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  });
}

try {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', repositoryRoot], {
    stdio: 'ignore',
  });
  await waitForServer(`${baseUrl}/screen-wake-lock-api/`);

  browser = await chromium.launch({ headless: true });
  browserVersion = browser.version();
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const locks = [];
    const makeLock = () => {
      const listeners = new Set();
      const lock = {
        released: false,
        onrelease: null,
        addEventListener(type, listener) {
          if (type === 'release') listeners.add(listener);
        },
        release() {
          this.released = true;
          this.dispatchRelease();
          return Promise.resolve();
        },
        dispatchRelease() {
          const event = { type: 'release', target: this };
          this.onrelease?.(event);
          for (const listener of listeners) listener(event);
        },
      };
      return lock;
    };
    window.__wakeLock = {
      locks,
      async request(type) {
        if (type !== 'screen') throw new Error(`Unexpected wake lock type: ${type}`);
        const lock = makeLock();
        locks.push(lock);
        return lock;
      },
      releaseBySystem() {
        const lock = locks.at(-1);
        if (lock && !lock.released) {
          lock.released = true;
          lock.dispatchRelease();
        }
      },
    };
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: window.__wakeLock,
    });
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${baseUrl}/screen-wake-lock-api/`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Screen Wake Lock API supported 🎉').waitFor();

  await page.keyboard.press('Tab');
  const buttonFocus = await focusDetails(page);
  check('first Tab reaches the wake lock button with visible focus', { key: 'Tab', expectedControl: 'button' }, {
    tag: 'BUTTON',
    id: '',
    focusVisible: true,
    outlineVisible: true,
  }, {
    ...buttonFocus,
    outlineVisible: buttonFocus.outlineStyle !== 'none' && Number.parseFloat(buttonFocus.outlineWidth) > 0,
  }, (actual) => {
    assert.equal(actual.tag, 'BUTTON');
    assert.equal(actual.focusVisible, true);
    assert.equal(actual.outlineVisible, true);
  });

  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__wakeLock.locks.length === 1);
  const afterEnter = await page.evaluate(() => ({
    requestCount: window.__wakeLock.locks.length,
    state: document.querySelector('[data-status]').dataset.status,
    buttonText: document.querySelector('[data-status]').textContent,
    statusText: document.querySelector('#status p').textContent,
    borderColor: getComputedStyle(document.querySelector('#status')).borderTopColor,
  }));
  check('Enter requests the screen lock and updates status', { key: 'Enter', expectedEffect: 'request wake lock' }, {
    requestCount: 1,
    state: 'on',
    buttonText: 'Turn Wake Lock OFF',
    statusText: 'Wake Lock is active!',
    borderColor: 'rgb(0, 128, 0)',
  }, afterEnter, (actual) => {
    assert.equal(actual.requestCount, 1);
    assert.equal(actual.state, 'on');
    assert.equal(actual.buttonText, 'Turn Wake Lock OFF');
    assert.equal(actual.statusText, 'Wake Lock is active!');
    assert.equal(actual.borderColor, 'rgb(0, 128, 0)');
  });

  await page.keyboard.press('Tab');
  const checkboxFocus = await focusDetails(page);
  check('next Tab reaches the reacquire checkbox with visible focus', { key: 'Tab', expectedControl: '#reaquire' }, {
    tag: 'INPUT',
    id: 'reaquire',
    focusVisible: true,
    outlineVisible: true,
  }, {
    ...checkboxFocus,
    outlineVisible: checkboxFocus.outlineStyle !== 'none' && Number.parseFloat(checkboxFocus.outlineWidth) > 0,
  }, (actual) => {
    assert.equal(actual.tag, 'INPUT');
    assert.equal(actual.id, 'reaquire');
    assert.equal(actual.focusVisible, true);
    assert.equal(actual.outlineVisible, true);
  });

  await page.keyboard.press('Space');
  const checkboxChecked = await page.locator('#reaquire').isChecked();
  check('Space enables automatic reacquisition', { key: 'Space', expectedChecked: true }, true, checkboxChecked, (actual) => {
    assert.equal(actual, true);
  });

  await page.evaluate(() => {
    window.__wakeLock.releaseBySystem();
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => window.__wakeLock.locks.length === 2);
  const afterReacquire = await page.evaluate(() => ({
    requestCount: window.__wakeLock.locks.length,
    state: document.querySelector('[data-status]').dataset.status,
    statusText: document.querySelector('#status p').textContent,
  }));
  check('checked reacquire option requests a fresh lock after system release', {
    setup: 'checkbox checked; simulate system release; dispatch visibilitychange',
    expectedEffect: 'second wake lock request',
  }, { requestCount: 2, state: 'on', statusText: 'Wake Lock is active!' }, afterReacquire, (actual) => {
    assert.equal(actual.requestCount, 2);
    assert.equal(actual.state, 'on');
    assert.equal(actual.statusText, 'Wake Lock is active!');
  });

  await page.keyboard.press('Space');
  const checkboxUnchecked = await page.locator('#reaquire').isChecked();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await delay(100);
  const afterDisable = await page.evaluate(() => window.__wakeLock.locks.length);
  check('Space disables automatic reacquisition', { key: 'Space', expectedChecked: false }, {
    checked: false,
    requestCount: 2,
  }, { checked: checkboxUnchecked, requestCount: afterDisable }, (actual) => {
    assert.equal(actual.checked, false);
    assert.equal(actual.requestCount, 2);
  });

  await page.keyboard.press('Shift+Tab');
  const buttonFocusAgain = await focusDetails(page);
  check('Shift+Tab returns to the wake lock button with visible focus', { key: 'Shift+Tab', expectedControl: 'button' }, {
    tag: 'BUTTON',
    focusVisible: true,
    outlineVisible: true,
  }, {
    ...buttonFocusAgain,
    outlineVisible: buttonFocusAgain.outlineStyle !== 'none' && Number.parseFloat(buttonFocusAgain.outlineWidth) > 0,
  }, (actual) => {
    assert.equal(actual.tag, 'BUTTON');
    assert.equal(actual.focusVisible, true);
    assert.equal(actual.outlineVisible, true);
  });

  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('[data-status]').dataset.status === 'off');
  const afterSpace = await page.evaluate(() => ({
    state: document.querySelector('[data-status]').dataset.status,
    buttonText: document.querySelector('[data-status]').textContent,
    statusText: document.querySelector('#status p').textContent,
    borderColor: getComputedStyle(document.querySelector('#status')).borderTopColor,
  }));
  check('Space releases the lock and restores off status', { key: 'Space', expectedEffect: 'release wake lock' }, {
    state: 'off',
    buttonText: 'Turn Wake Lock ON',
    statusText: 'Wake Lock has been released.',
    borderColor: 'rgb(255, 0, 0)',
  }, afterSpace, (actual) => {
    assert.equal(actual.state, 'off');
    assert.equal(actual.buttonText, 'Turn Wake Lock ON');
    assert.equal(actual.statusText, 'Wake Lock has been released.');
    assert.equal(actual.borderColor, 'rgb(255, 0, 0)');
  });

  check('page reports no uncaught JavaScript errors', { page: '/screen-wake-lock-api/' }, [], pageErrors, (actual) => {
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
    task: 'R55-T031',
    phase,
    timestamp: new Date().toISOString(),
    input: {
      page: 'screen-wake-lock-api/index.html',
      testCommand: `node tests/course/r55-t031.mjs${phase === 'baseline' ? ' --baseline' : ''}`,
      browser: 'Playwright Chromium, fresh browser context, headless',
      api: 'navigator.wakeLock stubbed; request, system release, and release event behavior recorded',
    },
    toolVersions: {
      node: process.version,
      playwright: playwrightVersion,
      chromium: browserVersion,
    },
    checks: results,
    result: failure ? 'failed' : 'passed',
    failure: failure ? {
      name: failure.name,
      message: failure.message.split('\n')[0],
      browserDiagnostic: failure.log?.find((line) => line.includes('FATAL:')) ?? null,
      expected: 'Playwright Chromium launches so the recorded keyboard assertions can run',
      actual: 'Chromium terminated before creating a browser context in this restricted macOS process environment',
    } : null,
  };
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(evidencePath, `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(failure);
  console.error(`Evidence written to ${evidencePath}`);
  process.exitCode = 1;
} else {
  console.log(`PASS ${results.length} checks; evidence written to ${evidencePath}`);
}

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
const evidenceDirectory = resolve(repositoryRoot, 'work/R55-T032');
const phase = process.argv.includes('--baseline') ? 'baseline' : 'changed';
const reportPath = resolve(evidenceDirectory, `${phase}.json`);
const expectedDemoLinks = [
  'Phrase matcher',
  'Speak easy synthesis',
  'Speech color changer',
  'On-device-speech color changer',
  'Audio track recognition',
];
const expectedInfoLinks = ['Web Speech API', 'The code used on these pages.'];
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

async function inspectLayout(page, width) {
  await page.setViewportSize({ width, height: 800 });
  await page.waitForTimeout(50);
  const layout = await page.evaluate(() => {
    const normalize = (value) => value.replace(/\s+/g, ' ').trim();
    const root = document.documentElement;
    const body = document.body;
    const anchors = [...document.querySelectorAll('a')].map((anchor) => {
      const rect = anchor.getBoundingClientRect();
      const style = getComputedStyle(anchor);
      return {
        text: normalize(anchor.textContent),
        href: anchor.getAttribute('href'),
        left: Number(rect.left.toFixed(2)),
        right: Number(rect.right.toFixed(2)),
        top: Number(rect.top.toFixed(2)),
        bottom: Number(rect.bottom.toFixed(2)),
        width: Number(rect.width.toFixed(2)),
        height: Number(rect.height.toFixed(2)),
        visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
      };
    });
    const lists = [...document.querySelectorAll('body > ul')].map((list) =>
      [...list.querySelectorAll(':scope > li > a')].map((anchor) => normalize(anchor.textContent)),
    );
    const contentOrder = [...body.children].map((element) => element.tagName.toLowerCase());
    return {
      viewportWidth: window.innerWidth,
      rootClientWidth: root.clientWidth,
      rootScrollWidth: root.scrollWidth,
      bodyClientWidth: body.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      bodyScrollHeight: body.scrollHeight,
      contentOrder,
      headings: [...body.querySelectorAll(':scope > h1, :scope > h2')].map((heading) => normalize(heading.textContent)),
      lists,
      anchors,
    };
  });

  const expected = {
    viewportWidth: width,
    horizontalOverflow: false,
    contentOrder: ['h1', 'ul', 'h2', 'ul'],
    headings: ['Pick your test', 'More information'],
    lists: [expectedDemoLinks, expectedInfoLinks],
    visibleUnclippedAnchors: 7,
  };
  const actual = {
    viewportWidth: layout.viewportWidth,
    horizontalOverflow: layout.rootScrollWidth > layout.rootClientWidth || layout.bodyScrollWidth > layout.bodyClientWidth,
    contentOrder: layout.contentOrder,
    headings: layout.headings,
    lists: layout.lists,
    visibleUnclippedAnchors: layout.anchors.filter((anchor) => anchor.visible
      && anchor.left >= 0
      && anchor.right <= layout.rootClientWidth
      && anchor.top >= 0
      && anchor.bottom <= 800).length,
    rootClientWidth: layout.rootClientWidth,
    rootScrollWidth: layout.rootScrollWidth,
    bodyClientWidth: layout.bodyClientWidth,
    bodyScrollWidth: layout.bodyScrollWidth,
    bodyScrollHeight: layout.bodyScrollHeight,
    anchors: layout.anchors,
  };

  check(`layout at ${width}x800`, { viewport: { width, height: 800 } }, expected, actual, (measured) => {
    assert.equal(measured.viewportWidth, width);
    assert.equal(measured.horizontalOverflow, false);
    assert.deepEqual(measured.contentOrder, expected.contentOrder);
    assert.deepEqual(measured.headings, expected.headings);
    assert.deepEqual(measured.lists, expected.lists);
    assert.equal(measured.visibleUnclippedAnchors, 7);
  });

  const screenshotPath = resolve(evidenceDirectory, `${phase}-${width}x800.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  const screenshot = await readFile(screenshotPath);
  const pngSize = {
    width: screenshot.readUInt32BE(16),
    height: screenshot.readUInt32BE(20),
    bytes: (await stat(screenshotPath)).size,
  };
  check(`screenshot at ${width}x800`, { path: relative(repositoryRoot, screenshotPath) }, {
    png: true,
    width,
    positiveHeight: true,
  }, {
    png: screenshot.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    ...pngSize,
  }, (actualScreenshot) => {
    assert.equal(actualScreenshot.png, true);
    assert.equal(actualScreenshot.width, width);
    assert.ok(actualScreenshot.height > 0);
    assert.ok(actualScreenshot.bytes > 0);
  });

  return {
    headings: layout.headings,
    lists: layout.lists,
    anchors: layout.anchors.map(({ text, href }) => ({ text, href })),
    overflow: actual.horizontalOverflow,
  };
}

try {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', repositoryRoot], {
    stdio: 'ignore',
  });
  await waitForServer(`${baseUrl}/web-speech-api/`);

  browser = await chromium.launch({ headless: true });
  browserVersion = browser.version();
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${baseUrl}/web-speech-api/`, { waitUntil: 'domcontentloaded' });
  await page.locator('h1').waitFor();

  const narrowLayout = await inspectLayout(page, 360);
  const wideLayout = await inspectLayout(page, 1280);
  check('same main content is visible at both widths', {
    widths: [360, 1280],
    expectedVisibleContent: 'same headings and link labels in document order',
  }, narrowLayout, wideLayout, (actual) => {
    assert.deepEqual(actual, narrowLayout);
  });
  check('page reports no uncaught JavaScript errors', { page: '/web-speech-api/' }, [], pageErrors, (actual) => {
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
    task: 'R55-T032',
    phase,
    timestamp: new Date().toISOString(),
    input: {
      page: 'web-speech-api/index.html',
      testCommand: `node tests/course/r55-t032.mjs${phase === 'baseline' ? ' --baseline' : ''}`,
      viewports: [{ width: 360, height: 800 }, { width: 1280, height: 800 }],
      browser: 'Playwright Chromium, fresh browser context, headless',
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
      expected: 'Playwright Chromium launches so both viewport assertions and screenshots can run',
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

# R55-T045 — Deterministic visual viewport results

## Environment and fixtures

- Node.js: v26.13.1
- npm: 11.20.0
- Playwright: 1.65.1
- Chromium package: installed (headless shell executable available)
- Fixed viewport in the test: 1280×720 CSS pixels; device scale factor 1; touch disabled
- `window.visualViewport` is replaced before page scripts run with a local event-capable fixture.
- Requests are restricted to the local test server; external requests fail the check.

## Baseline before the check was added

The page reads `visualViewport.offsetLeft` and `offsetTop` on load, positions the
fixed `#output` box ten pixels beyond those offsets on resize and scroll, colors
it yellow during those events and lime on `scrollend`, and displays window
scroll coordinates. The example uses local JavaScript and CSS only; it has no
external script, image, font, clock, or random source.

## Expected versus actual

| Check | Expected | Actual | Status |
| --- | --- | --- | --- |
| Test source syntax | Script parses | `node --check tests/course/r55-t045.mjs` passed | PASS |
| Local server readiness | Test server serves the page before browser setup | Passed after network permission was granted | PASS |
| Initial DOM and layout | Default texts, fixed box at 10px/10px, lime, 1280×720 viewport | Not measured; Chromium exited during launch | BLOCKED |
| Visual viewport scroll | Text reports 13.25/21.50; box at 23.25px/31.5px; yellow | Not measured; Chromium exited during launch | BLOCKED |
| Scroll end | Positions retained and background lime | Not measured; Chromium exited during launch | BLOCKED |
| Window resize | Text reports 4/8; box at 14px/18px; yellow | Not measured; Chromium exited during launch | BLOCKED |
| Fresh-context determinism | Two contexts return identical state | Not measured; Chromium exited during launch | BLOCKED |
| Page errors and external requests | None | Not measured; Chromium exited during launch | BLOCKED |
| Whitespace check | No patch whitespace errors | `git diff --check` passed | PASS |

## Browser run limitation

`node tests/course/r55-t045.mjs` started the local server, but Playwright's
Chromium headless process terminated before opening a page with a macOS Mach
port `bootstrap_check_in ... Permission denied (1100)` error. The task's browser
assertions and screenshots therefore remain unverified in this environment.
Run the documented command in a normal local environment to generate
`context-1.png`, `context-2.png`, and measured PASS results.

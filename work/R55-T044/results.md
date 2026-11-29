# R55-T044 — Resize event repeat-interaction results

## Environment

- Node.js: v26.13.1
- npm: 11.20.0
- Playwright: 1.65.1
- Chromium package installed: yes
- Local HTTP server started: yes
- Browser process launched in this Codex sandbox: no

## Baseline before the change

The page registered one resize handler but left both output fields blank until
the first resize event. The handler updates existing spans; it creates no
timers or DOM nodes.

## Expected versus actual after the change

| Check | Expected | Actual | Status |
| --- | --- | --- | --- |
| Initial dimensions | Current height and width on page load | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| First resize interaction | One handler call and one output node per dimension | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Second resize interaction | One handler call and one output node per dimension | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Unexpected JavaScript errors | None | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Test syntax | Script parses | `node --check tests/course/r55-t044.mjs` passed | PASS |

## Browser run limitation

`node tests/course/r55-t044.mjs` starts the HTTP server, then exits non-zero
when Chromium launch fails with macOS `bootstrap_check_in ... Permission
denied` (`KERN_SUCCESS` check). Run the documented command in a normal local
environment to generate the screenshot and measured results.

## Evidence files

The successful Playwright run writes `after-two-resizes.png` next to this file.

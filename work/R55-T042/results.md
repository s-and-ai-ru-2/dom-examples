# R55-T042 — Responsive layout regression results

## Environment

- Node.js: v26.13.1
- npm: 11.20.0
- Playwright: 1.65.1
- Chromium package installed: yes
- Browser process launched in this Codex sandbox: no

## Baseline before the change

The previous task conversation measured a 491px viewport with a 502px document
scroll width, leaving 11px of horizontal overflow. The original iframe has a
fixed 480px content width plus its border, so it also exceeds the requested
360px viewport. The form's percentage widths could also exceed the narrow form
box when inline whitespace was counted.

## Expected versus actual after the change

| Check | Expected | Actual | Status |
| --- | --- | --- | --- |
| 360×800 document and controls | No horizontal overflow; controls fit in order | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| 1280×800 document and controls | No horizontal overflow; controls fit in order | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| MessageChannel exchange | Parent receives replies, input clears, iframe lists both messages | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| JavaScript errors | None | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Test syntax | Script parses | `node --check tests/course/r55-t042.mjs` passed | PASS |

## Browser run limitation

`node tests/course/r55-t042.mjs` starts the HTTP server, then exits non-zero when
Chromium launch fails with macOS `bootstrap_check_in ... Permission denied`
(`KERN_SUCCESS` check). The sandbox does not allow the browser process to start.
Run the documented command in a normal local environment to generate the two
viewport screenshots and replace the blocked rows with measured results.

## Evidence files

The successful Playwright run writes `layout-360x800.png` and
`layout-1280x800.png` next to this file.

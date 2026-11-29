# R55-T043 — SourceBuffer fallback regression results

## Environment

- Node.js: v26.13.1
- npm: 11.20.0
- Playwright: 1.65.1
- Chromium package installed: yes
- Local HTTP server started: yes
- Browser process launched in this Codex sandbox: no

## Baseline before the change

The page contained only a video and a Load button. It had no user-visible
status. The script did not check HTTP response status or empty content, and
rejected fetch/buffer operations were not caught.

## Expected versus actual after the change

| Check | Expected | Actual | Status |
| --- | --- | --- | --- |
| Initial state | Readable ready message | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Failed asset | Readable error and enabled retry | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Restored fixture | Successful state after retry | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Unexpected JavaScript errors | None | Not measured: Chromium could not launch in this sandbox | BLOCKED |
| Test syntax | Script parses | `node --check tests/course/r55-t043.mjs` passed | PASS |

## Browser run limitation

`node tests/course/r55-t043.mjs` starts the HTTP server, then exits non-zero
when Chromium launch fails with macOS `bootstrap_check_in ... Permission
denied` (`KERN_SUCCESS` check). Run the documented command in a normal local
environment to generate the screenshots and measured results.

## Evidence files

The successful Playwright run writes `request-error.png` and `recovered.png`
next to this file.

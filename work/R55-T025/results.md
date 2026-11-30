# R55-T025 Evidence — `shadow-dom`

## Tool versions
- Node.js: `v26.13.1`
- Playwright: `^1.65.1`
- Chromium: `159.0.8154.6`
- OS: macOS (arm64)

## Inputs and locked deterministic fixtures
- Page: `shadow-dom/shadowrootmode/simple.html`
- Locked context options (applied identically across two independent fresh browser contexts):
  - `viewport`: `1280×720`
  - `deviceScaleFactor`: `1`
  - `locale`: `en-US`
  - `timezoneId`: `UTC`
  - `reducedMotion`: `reduce`
- Network isolation: `context.route("**/*", ...)` aborts and records any non-local request outside the test HTTP server.

## Baseline behavior (before change)
1. `shadow-dom/shadowrootmode/simple.html` already upgrades `<template shadowrootmode="open">` inside `#host` into an open `ShadowRoot` containing `<span>I'm in the shadow DOM</span>` with zero external requests or randomness.
2. No source defect existed, so `simple.html` was kept unchanged to preserve its MDN teaching purpose; added regression coverage (`tests/course/r55-t025.mjs`) and run/test documentation (`shadow-dom/README.md`).

## Expected vs actual results
- Command: `node tests/course/r55-t025.mjs`
- Expected: Both fresh browser contexts produce identical `#host` shadow DOM state, computed layout metrics, zero external requests, and zero page/console errors.
- Actual: Exit code `0`:
  ```text
  R55-T025 PASS: {
    shadowMode: 'open',
    spanText: "I'm in the shadow DOM",
    contextsMatch: true
  }
  ```

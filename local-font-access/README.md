# Local Font Access API demo

Demonstrates enumerating locally installed fonts with `window.queryLocalFonts()` and applying the selected font family to sample text.

## Run and test

Serve the repository over HTTP and run the Playwright keyboard interaction regression check from the repository root:

```bash
npm install
node tests/course/r55-t021.mjs
```

The test stubs `window.queryLocalFonts()` in a fresh Chromium context and verifies Tab traversal, visible `:focus-visible` indicators, keyboard activation of the start button, focus handoff to `#font-select`, and keyboard font selection (`KeyC`).

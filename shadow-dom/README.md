# Shadow DOM

- [Simple `<template shadowrootmode="open">` example](https://mdn.github.io/dom-examples/shadow-dom/shadowrootmode/simple.html)
- [CSS scoping with `<template shadowrootmode="open">`](https://mdn.github.io/dom-examples/shadow-dom/shadowrootmode/scoping.html)

## Run and test

Serve the repository over HTTP and run the deterministic Playwright regression check for `shadow-dom/shadowrootmode/simple.html`:

```bash
npm install
node tests/course/r55-t025.mjs
```

The test locks viewport, locale, timezone, device scale factor, and reduced-motion fixtures, rejects any external network requests, and asserts identical `#host` declarative shadow DOM and computed layout state across two fresh Chromium browser contexts.

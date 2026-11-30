# Pointer Lock Demo

Demonstrates the [Pointer Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_Lock_API) in [`index.html`](index.html).

## Motion and keyboard focus

- **No continuous motion:** This page is static and uses no CSS animations or transitions (`prefers-reduced-motion: reduce` leaves all text, `#tracker`, and `<canvas>` controls usable).
- **Keyboard focus & responsive layout:** `<canvas>` is keyboard-focusable (`tabindex="0"`) with a visible `:focus-visible` outline (`3px solid #005fcc`), and the layout adapts cleanly to narrow viewports without horizontal overflow.

## Running and testing

Serve the repository over HTTP (for example, `python3 -m http.server`) and open `pointer-lock/index.html`.

To run the automated Playwright regression test:

```bash
cd tests/course && npm install
cd ../..
node tests/course/r55-t039.mjs
```

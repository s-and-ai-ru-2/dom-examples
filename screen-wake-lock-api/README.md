# Screen Wake Lock demo

Use Tab to focus the wake lock button and press Enter or Space to turn it on or off. Tab moves to the reacquire checkbox; press Space to enable or disable reacquisition when the page becomes visible again. The focused control retains the browser's visible focus indicator.

## Keyboard regression check

From the repository root, install the pinned test dependency and run the Playwright check:

```sh
npm install --prefix tests/course
node tests/course/r55-t031.mjs
```

The check serves the repository locally, stubs the Screen Wake Lock API, and verifies keyboard focus, visible focus, activation, status changes, reacquisition, and uncaught page errors. It writes the run details to `work/R55-T031/changed.json`.

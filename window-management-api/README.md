# Window Management API demo

The demo opens MDN learning pages in a layout based on the available screens when the Window Management API is supported. Otherwise, it shows links to those pages.

## Repeat interaction regression check

From the repository root, install the pinned test dependency and run the Playwright check:

```sh
npm install --prefix tests/course
npm exec --prefix tests/course -- playwright install chromium
node tests/course/r55-t034.mjs
```

The local fixture stubs `getScreenDetails()` and popup windows. It checks repeated script initialization, repeated button clicks, and cleanup after a popup closes; it does not open real windows or inspect physical screens. Expected output is one button and popover, four mocked windows per active run, one close monitor, and zero test-created timers or listeners after the windows close. A passing run reports `tests 1`, `pass 1`, `fail 0`. Run details are saved under `work/R55-T034/`.

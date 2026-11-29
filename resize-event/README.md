# Resize event demo

Resize the browser window to update the displayed width and height. The page
also reports its current dimensions immediately when it loads.

## Automated repeat-interaction check

From the repository root, run:

```bash
npm ci
npx playwright install chromium
node tests/course/r55-t044.mjs
```

The regression changes the viewport twice in a fresh browser context and checks
that each resize produces one update without adding output nodes or duplicate
listeners. Results and the screenshot are saved under `work/R55-T044/`.

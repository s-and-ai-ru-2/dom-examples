# Visual viewport API demo

The page shows the visual viewport offsets and the window scroll coordinates.
Its fixed output box moves as the visual viewport scrolls and changes color
while scrolling, then returns to lime on `scrollend`.

## Deterministic regression check

From the repository root, run:

```bash
npm ci
npx playwright install chromium
node tests/course/r55-t045.mjs
```

The check uses a fixed 1280×720 viewport and a local `visualViewport` event
fixture in two fresh browser contexts. It does not depend on pinch zoom,
physical device state, or an external service. Results and screenshots are
saved under `work/R55-T045/`.

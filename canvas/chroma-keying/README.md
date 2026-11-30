# Canvas chroma keying demo

The page uses the bundled `media/video.mp4` as its video source and `media/foo.png` as the chroma-key canvas background. `processor.js` copies a half-size frame to `#c1`, clears the alpha channel for matching green-screen pixels, and writes the processed frame to `#c2`.

## Deterministic browser check

From the repository root, install the pinned Playwright dependency and Chromium, then run:

```sh
npm install --prefix tests/course
npm exec --prefix tests/course -- playwright install chromium
node tests/course/r55-t035.mjs
```

The check serves the real page locally in two fresh contexts with an 800×600 viewport. It loads the bundled media and image fixtures, stubs video dimensions, canvas pixels, and the zero-delay frame timer, and verifies the rendered canvases and alpha output. Expected output is one passing test with identical assertions in both contexts. Run details are saved under `work/R55-T035/`.

To record the current source behavior as a baseline, run `node tests/course/r55-t035.mjs --baseline` before the regular command.

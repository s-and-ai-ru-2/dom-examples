# R55-T022 Evidence — `navigation-api`

## Tool versions
- Node.js: `v26.13.1`
- Playwright: `^1.65.1`
- Chromium: `159.0.8154.6`
- OS: macOS (arm64)

## Inputs and viewports
- Page: `navigation-api/index.html`
- Viewports: `360×800` (mobile) and `1280×800` (desktop)
- Console fixture: long unbroken error trace written to `#console` (`Error: SimulatedLongStackTraceWithoutSpaces at http://127.0.0.1:8080/navigation-api/index.html:109:15 -> navigation.intercept()`).

## Baseline behavior (before change)
1. Clean load at `360×800`: `docScrollWidth: 360` (`innerWidth: 360`).
2. When `#console` received a long preformatted line (`white-space: pre` without `overflow-x: auto` or `max-width: 100%`), `docScrollWidth` expanded to `1095px` at `360×800` (`consoleScrollWidth: 1070`, `consoleClientWidth: 310`), causing page-wide horizontal overflow.
3. `#console::before` (`top: 0`) overlapped the top `0.5rem` padding area of `#console`, `label` elements were inline, and `dialog` lacked a mobile `max-width` constraint.

## Changed behavior (after fix)
1. `navigation-api/style.css`: added `max-width: 100%; box-sizing: border-box; overflow-x: auto;` and `padding: 1.5rem 0.5rem 0.5rem;` to `#console`, `display: block; margin: 0.5rem 0;` to `label`, and `max-width: calc(100vw - 2rem); box-sizing: border-box;` to `dialog`.
2. `navigation-api/index.html`: labelled `#console` with `role="region"` and `aria-label="Error Console (scrollable)"`.
3. Screenshots saved at `work/R55-T022/360x800.png` and `work/R55-T022/1280x800.png` confirming matching content without page overflow.

## Expected vs actual results
- Command: `node tests/course/r55-t022.mjs`
- Expected: `docScrollWidth <= innerWidth` at both `360×800` and `1280×800`, `#console` scrollable/labelled, `#cancel-navigation` / `#add-delay` / `#are-you-sure` unclipped and ordered.
- Actual: Exit code `0`:
  ```text
  R55-T022 PASS: {
    mobile: {
      viewport: '360x800',
      docScrollWidth: 360,
      innerWidth: 360,
      consoleScrollWidth: 1158,
      consoleClientWidth: 310,
      dialogRight: 345
    },
    desktop: {
      viewport: '1280x800',
      docScrollWidth: 1280,
      innerWidth: 1280,
      consoleScrollWidth: 1230,
      consoleClientWidth: 1230,
      dialogRight: 1202
    }
  }
  ```

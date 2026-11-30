# R55-T021 Evidence — `local-font-access`

## Tool versions
- Node.js: `v26.13.1`
- Playwright: `^1.65.1`
- Chromium: `159.0.8154.6`
- OS: macOS (arm64)

## Inputs and fixture
- Page: `local-font-access/index.html`
- Native API stub: `window.queryLocalFonts()` returning:
  1. `{ family: "Georgia", fullName: "Georgia Regular" }`
  2. `{ family: "Courier New", fullName: "Courier New Regular" }`
  3. `{ family: "Verdana", fullName: "Verdana Regular" }`

## Baseline behavior (before change)
1. Pressing `Tab` reached `<button>Get your local fonts</button>`.
2. Activating the button via `Enter` populated `#font-select` (`display: block`, 2 options) and hid `.start-button-container` (`display: none`), causing `document.activeElement` to drop back to `BODY` instead of transferring focus to `#font-select`.
3. `local-font-access/index.css` had no explicit `:focus-visible` rule for interactive controls.

## Changed behavior (after fix)
1. `local-font-access/index.js`: calls `selectElem.focus()` after revealing `.select-container` and hiding `.start-button-container`.
2. `local-font-access/index.css`: adds `2px solid #005fcc` (`outline-offset: 2px`) `:focus-visible` outline for `button`, `select`, and `a`.
3. `tests/course/r55-t021.mjs`: verifies zero positive `tabindex` attributes, `Tab` focus on the start button with visible outline, `Enter` activation transferring focus to `#font-select`, keyboard selection (`KeyC`) updating `.sample-text` `fontFamily` from `Georgia` to `Courier New`, `Tab`/`Shift+Tab` traversal across links and `#font-select`, and zero page/console errors.

## Expected vs actual results
- Command: `node tests/course/r55-t021.mjs`
- Expected: Exit code `0`, `buttonFocus: 'Get your local fonts'`, `selectFocusId: 'font-select'`, `initialFont: 'Georgia'`, `updatedFont: 'Courier New'`.
- Actual: Exit code `0`:
  ```text
  R55-T021 PASS: {
    buttonFocus: 'Get your local fonts',
    selectFocusId: 'font-select',
    initialFont: 'Georgia',
    updatedFont: 'Courier New'
  }
  ```

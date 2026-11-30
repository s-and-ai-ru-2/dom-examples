# R55-T023 Evidence — `insert-adjacent`

## Tool versions
- Node.js: `v26.13.1`
- Playwright: `^1.65.1`
- Chromium: `159.0.8154.6`
- OS: macOS (arm64)

## Inputs and fixture
- Page: `insert-adjacent/insertAdjacentText.html`
- Empty/invalid inputs tested: `""` (empty input) and `"   "` (whitespace-only input)
- Valid recovery inputs tested: `"Hello "` (`Insert before`) and `" world!"` (`Insert after`), followed by `Reset demo`.

## Baseline behavior (before change)
1. Clicking `.before` or `.after` with an empty `<input>` silently called `para.insertAdjacentText(..., "")` with zero user feedback (`hasFeedback: false`).

## Changed behavior (after fix)
1. `insert-adjacent/insertAdjacentText.html`: added `<p class="status" role="status" aria-live="polite"></p>` and a shared `insertText(position)` helper that displays `"Please enter some text before inserting."` (`.status.error`) on empty/whitespace input without mutating `section p`, clears the error and updates `section p` on valid input, and resets the status alongside input and paragraph on `Reset demo`.
2. Added accessible `aria-label="Text to insert"` to the `<input>`.

## Expected vs actual results
- Command: `node tests/course/r55-t023.mjs`
- Expected: Empty/whitespace input displays `.status.error` without changing `section p`; valid input recovers and updates `section p`; reset restores `"This is my text"` and clears `.status`; zero page/console errors.
- Actual: Exit code `0`:
  ```text
  R55-T023 PASS: {
    emptyError: 'Please enter some text before inserting.',
    recoveredText: 'Hello This is my text world!',
    resetText: 'This is my text'
  }
  ```

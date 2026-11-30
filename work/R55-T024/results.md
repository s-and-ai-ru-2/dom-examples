# R55-T024 Evidence — `prompt-api-web-storage`

## Tool versions
- Node.js: `v26.13.1`
- Playwright: `^1.65.1`
- Chromium: `159.0.8154.6`
- OS: macOS (arm64)

## Inputs and fixture
- Page: `prompt-api-web-storage/index.html`
- Native API stub: `window.LanguageModel` (`availability: "available"`, `create()` async with 40ms delay, `prompt(text, { signal })` with 60ms delay and `AbortSignal` support).
- Sequence tested: repeated `#prompt-text` focus/blur/focus while `create()` is pending, then `#submit` ("First prompt"), `#submit` ("Second prompt") + `#abort`, `#submit` ("Third prompt"), and `#delete-session`.

## Baseline behavior (before change)
1. Focusing `#prompt-text`, blurring, and focusing again before `getSession()` resolved triggered `LanguageModel.create()` twice (`createCount: 2`).
2. `handleSubmission` attached a new anonymous `click` listener to `#abort` on every submission without `{ once: true }` or `removeEventListener`, leaking/duplicating abort handlers across repeated submissions.

## Changed behavior (after fix)
1. `prompt-api-web-storage/index.js`: added `initPromise` guard so repeated `focus` events cannot trigger duplicate `LanguageModel.create()` calls.
2. `prompt-api-web-storage/index.js`: registered `onAbort` with `{ once: true }` and removed it in `finally`, while restoring `submitBtn.disabled = false` and `abortBtn.disabled = true` on both completion and abort.

## Expected vs actual results
- Command: `node tests/course/r55-t024.mjs`
- Expected: `createCalls: 1`, `promptCalls: 3`, `abortEvents: 1`, `historyAfterThirdSubmit: 4`, `storedAfterDelete: null`, zero page/console errors.
- Actual: Exit code `0`:
  ```text
  R55-T024 PASS: {
    createCalls: 1,
    promptCalls: 3,
    abortEvents: 1,
    historyAfterThirdSubmit: 4,
    storedAfterDelete: null
  }
  ```

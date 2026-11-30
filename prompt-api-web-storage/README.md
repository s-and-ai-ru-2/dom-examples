# Prompt API Web Storage demo

Demonstrates persisting conversation history in `localStorage` across Prompt API (`LanguageModel`) sessions, with query abort and session deletion controls.

## Run and test

Serve the repository over HTTP and run the Playwright repeat-initialization and listener-lifecycle regression check:

```bash
npm install
node tests/course/r55-t024.mjs
```

The test stubs `window.LanguageModel` in a fresh Chromium context and verifies that repeated `#prompt-text` focus events initialize a single session, repeated `#submit` and `#abort` cycles do not duplicate abort listeners or history entries, and `#delete-session` clears saved `localStorage` state.

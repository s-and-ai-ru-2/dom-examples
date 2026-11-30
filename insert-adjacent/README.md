# `insertAdjacentElement()` and `insertAdjacentText()` demos

Demonstrates inserting elements and text nodes relative to a target element using `Element.insertAdjacentElement()` and `Element.insertAdjacentText()`.

## Run and test

Serve the repository over HTTP and run the Playwright empty/error state and recovery regression check:

```bash
npm install
node tests/course/r55-t023.mjs
```

The test exercises `insert-adjacent/insertAdjacentText.html` with empty and whitespace-only input (verifying the `.status.error` feedback without modifying target text), then verifies recovery on valid input (`Insert before`, `Insert after`) and state restoration via `Reset demo`.

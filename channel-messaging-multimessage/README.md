# Channel messaging demo

This example sends messages from the parent page to an iframe over a
`MessageChannel`. The iframe lists each received message and replies to the
parent, which updates the message output.

## Responsive layout check

From the repository root, run:

```bash
npm ci
npx playwright install chromium
node tests/course/r55-t042.mjs
```

The check serves this example locally and verifies its layout and message
exchange at 360×800 and 1280×800. It writes the test results and screenshots to
`work/R55-T042/`.

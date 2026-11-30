# MDN interest invoker examples

This set of examples demonstrates usage of [Interest invokers](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using_interest_invokers).

- [Popover examples](popover-examples/): Demonstrates a couple of examples of displaying popovers via interest invokers, including a typical link preview popover.
- [Style preview](style-preview/): Demonstrates non-popover usage of interest invokers. In this example, several buttons can be pressed to apply different style themes to a style preview pane. Interest invokers have been used to progressively enhance the demo, making it so that hovering/focusing the buttons previews the styles on the pane without having to click to apply each one.
- [Stock tracking example](stock-moving/): A more complex example that shows a greengrocer's stock represented by buttons in different columns. You can hover/focus a stock button to start incrementing a number of items to move, and then click the butotn to move them over to the other column.

## Running and testing

Serve the repository over HTTP (for example, `python3 -m http.server`) and open `interest-invokers/stock-moving/index.html`.

To run the automated Playwright regression test (which verifies the real page and confirms a deliberately broken `interest` event-binding fixture fails):

```bash
cd tests/course && npm install
cd ../..
node tests/course/r55-t040.mjs
```

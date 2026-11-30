# Navigation API demo

Demonstrates intercepting same-document and cross-document navigations with the Navigation API (`navigation.addEventListener("navigate", ...)`), cancelling navigations with a modal dialog, and adding artificial async delays.

## Run and test

Serve the repository over HTTP and run the Playwright responsive-layout regression check at `360×800` and `1280×800`:

```bash
npm install
node tests/course/r55-t022.mjs
```

The test verifies zero unintended page-level horizontal overflow at both widths (including when `#console` contains long preformatted error output), confirms `#console` remains an intentionally scrollable and labelled region, checks control visibility/non-clipping (`#cancel-navigation`, `#add-delay`, `#are-you-sure`), and asserts vertical content order.

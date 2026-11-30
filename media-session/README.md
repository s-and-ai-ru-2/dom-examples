# Media Session API Demo

Demonstrates the [Media Session API](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API) in [`index.html`](index.html) with `#playlist` and `#status`, plus an isolated plain-text rendering companion in [`text-companion.html`](text-companion.html).

## Running and testing

Serve the repository over HTTP (for example, `python3 -m http.server`) and open `media-session/index.html` or `media-session/text-companion.html`.

To run the automated Playwright regression test:

```bash
cd tests/course && npm install
cd ../..
node tests/course/r55-t038.mjs
```

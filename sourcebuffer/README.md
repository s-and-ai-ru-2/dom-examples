# SourceBuffer example

This example uses the Media Source Extensions API to fetch an MP4 fragment and
append it to a `SourceBuffer`. The status message reports when the example is
ready, loading, unsupported, or unable to load the asset. After a failed
request, choose **Load** again to retry.

## Automated empty and error state check

From the repository root, run:

```bash
npm ci
npx playwright install chromium
node tests/course/r55-t043.mjs
```

The regression uses a local fixture that returns a failed response once and a
restored asset on retry. Results and screenshots are saved under
`work/R55-T043/`.

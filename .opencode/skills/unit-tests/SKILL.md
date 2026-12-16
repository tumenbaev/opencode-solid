---
name: unit-tests
description: Use for Bun tests in OpenCode Solid, especially focused runs, Solid JSX or Happy DOM preload issues, and failures that only appear in a package suite.
---

# Bun tests

In `packages/app`, `test:unit` runs `src` and `test:browser` runs `test-browser`. Both use Happy DOM. A bare `bun test` skips the scripts' browser conditions and Solid JSX preload. For a single file:

```sh
bun test --conditions=browser --preload ../ui/test/solid-jsx.ts --preload ./happydom.ts ./src/servers/connect/pairing.test.ts
```

## When the focused result is misleading

- `packages/app/package.json` excludes a few files from the shared run, then runs those with `--isolate`. Match the file's actual group when reproducing a failure. A standalone pass can hide `mock.module` leaking into the next file.
- `packages/gui-plugins/script/test.ts` runs two workers with `--no-isolate` outside Windows. Reproduce ordering failures through that wrapper, not just a single test process.
- `packages/app/happydom.ts` stubs canvas `measureText` as `text.length * 8`. A passing width assertion says nothing about actual font metrics, clipping or wrapping. Verify those in Chromium.

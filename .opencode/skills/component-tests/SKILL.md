---
name: component-tests
description: Use for Playwright component-tests in packages/app or packages/session-ui, Lab pages and fixtures, hidden lab roots or unexpected Vite reloads during mount.
---

# Lab component tests

Run from `packages/app` for app controls or `packages/session-ui` for transcript components. Example from `packages/app`:

```sh
PLAYWRIGHT_LAB_PORT=6216 bun run test:components -- component-tests/composer.spec.ts
```

Playwright reuses an existing Lab server on port 6006 by default, even if it belongs to another checkout.

## Mount the right state

- `../../lab/playwright/test` provides `mount(id, { args, globals })`. If `#lab-root` stays hidden, open `/?id=<id>` directly. IDs combine the `*.lab.tsx` meta ID or kebab-cased title, `--`, and the kebab-cased export, not the filename.
- URL arguments use typed defaults to decode booleans and numbers. `;` splits values, so use a scenario key for complex data.
- Portaled menus and drawers are outside the returned root. Locate them from `page`. For geometry, await `document.fonts.ready` in the browser and account for frame padding unless using fullscreen layout.

## Fixtures and unexpected reloads

For lifecycle probes, mount a light page for styles, then import the fixture inside `page.evaluate`. It needs its own providers. Build the URL with `sourceURL(new URL("./example.fixture.tsx", import.meta.url))`. Handwritten `/@fs/` paths can load a second instance of a context.

Keep the relative path literal and include the extension. `packages/lab/vite.config.ts` scans specs to pre-bundle dependencies. A missed import can trigger `optimized dependencies changed` in **another worker**, wiping all post-mount state. For lost execution contexts or `Outdated Optimize Dep`, check the scan with a cold `packages/lab/node_modules/.vite` cache. Changing ports doesn't isolate that cache.

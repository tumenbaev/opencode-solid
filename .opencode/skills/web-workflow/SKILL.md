---
name: web-workflow
description: Use for local setup, dev servers, typechecking, choosing a test suite, or rebuilding the browser assets served by OpenCode.
---

# Build and verify the web client

From `opencode-solid` with Bun 1.4.5 and a checkout that preserves symlinks:

```sh
bun install --frozen-lockfile
bun run --cwd packages/app dev
```

Vite targets `http://localhost:4096` in dev. Override with `VITE_OPENCODE_SERVER_HOST` and `VITE_OPENCODE_SERVER_PORT`. For components without a backend, `bun run --cwd packages/lab dev` serves fixtures on port 6006.

## Choose checks by what changed

- `bun run typecheck` covers the workspace. `bun run test` covers **only** app unit and simulated DOM tests.
- Target one package with `bun run --cwd packages/session-ui test` or `typecheck`, substituting the owner.
- For Chromium, run `test:components` in `packages/app` or `packages/session-ui` for one surface; `test:e2e:local` in `packages/app` for navigation, persisted state or streaming across surfaces.

## Build for the service

`bun run build` writes the same-origin UI to `packages/app/dist`. From `../opencode`, `bun script/rebuild.ts --web` installs and builds it; omit `--web` to rebuild the CLI too.

Check `opencode service get env OPENCODE_WEB_DIR`. If it points at this `dist`, the build replaces live assets. Refresh the browser; don't restart the service or repeat `service set env`, which stops it.

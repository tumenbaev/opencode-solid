---
name: repo-overview
description: Use to locate a feature in OpenCode Solid, decide which repository or package owns a change, or trace session data from the API to the view.
---

# OpenCode Solid

`opencode-solid` (`main`) is the standalone SolidJS browser client. The sibling `../opencode` (`production`) owns the CLI, TUI and service. Both clients use the same server sessions. The backend repo's `solid` branch is an archive; its Rune UI is unrelated.

`packages/client`, `packages/protocol` and `packages/schema` are local snapshots. Backend rebases don't update them. For API drift, compare the actual payload with the local contract. Keep the browser build independent of the backend checkout.

## Ownership under `packages/`

- Startup and navigation: `app/src/entry.tsx` → `app.tsx` → `shell/`. Input lives in `app/src/composer/`.
- Stale data: follow `client/src/solid/` → `app/src/runtime/server/` → `app/src/session/`. Check server and session identity at each boundary.
- Transcript: `session-ui` renders messages, tools and diffs. `app/src/session/timeline/` owns the viewport, virtualization and scroll position.
- Terminal: `gui-plugins/src/terminal/` owns the panel and touch controls; `client/src/solid/pty.ts` owns ticket exchange and WebSocket setup.
- Shared controls, styles and motion live in `ui`; `lab` hosts isolated component states.

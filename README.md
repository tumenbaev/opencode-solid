# OpenCode Solid

The SolidJS browser client for [tumenbaev/opencode](https://github.com/tumenbaev/opencode/tree/production).
Use `opencode pair` to continue a terminal session in a browser. The OpenCode service serves both the
static files and the API; no desktop app, separate web server or additional port is required.

## Build

Use Bun 1.4.5 and a checkout that preserves symlinks.

```sh
bun install --frozen-lockfile
bun run build
```

This produces a same-origin build in `packages/app/dist`. To configure an existing compatible CLI
**once**, run the following from this repository's root. This stops the service; skip it if the path
is already configured.

```sh
opencode service set env OPENCODE_WEB_DIR "$PWD/packages/app/dist"
opencode pair
```

If you also build the CLI from source, keep `opencode` and `opencode-solid` as sibling directories.
From `opencode` on `production`, `bun script/rebuild.ts` builds both, `--web` builds just the UI,
and `--cli` builds just the CLI. See [browser setup](packages/app/README.md) for pairing behind a proxy.

## Development

- `packages/app` contains the browser app, `packages/session-ui` renders sessions, and
  `packages/gui-plugins` includes the terminal. `packages/ui` contains shared controls and styles.
- `bun run lint` checks those four packages and `packages/plugin/src/gui` with Oxlint.
  Lint covers correctness, GUI import boundaries, and browser safety; formatting stays with Prettier.
- `bun run typecheck` checks the workspaces with typecheck scripts.
- `bun run test` runs the app's unit and simulated browser suites. For other workspaces, run
  `bun run --cwd packages/session-ui test` or substitute the package you changed.
- See [app testing](packages/app/README.md) for Playwright. `packages/lab` supports component tests.
- The [GUI host](packages/gui-plugins/README.md) runs built-in browser features only. Desktop browsers
  and mobile PWAs use the same build. Server plugins run on the OpenCode service, not in the page.

## Provenance

This is an independent snapshot of the [Solid branch at `eca536e341`](https://github.com/tumenbaev/opencode/tree/eca536e341c0e4ee9c31eab84cbe62a63607b7e0),
derived from [OpenCode](https://github.com/anomalyco/opencode). The original branch preserves the history.
The client, protocol and schema are local snapshots, not automatically synchronized with the backend.
Update them here when compatibility changes require it. The AI source supports plugin types; provider
recordings and backend tooling are not included.

See [LICENSE](LICENSE) and [third-party notices](NOTICE.md).

# Built-in GUI plugins

The browser app's features outside the core shell are built-in GUI plugins, including terminal, files, review, browser artifact links and updates. The app host in `packages/app/src/runtime/plugin/` runs them directly. There is no main-process host, external GUI bundle loader, IPC, native menu or embedded page. Browser pairing remains an app feature; the native pairing host, SSH and WSL integrations are gone. The updater provides web updates and What's New.

The SDK is in [`packages/plugin/src/gui`](../plugin/src/gui), imported as `@opencode/plugin/gui`. [`AGENTS.md`](AGENTS.md) has the detailed development rules. The host-only `@opencode/plugin/gui/host` provides `compose`; `@opencode/plugin/gui/builtin` provides helpers reserved for built-ins, including `onIdle`, store migrations and lazy locale catalogs.

## Anatomy and registration

Each built-in has a folder with `index.ts` (`Plugin.define` for stores, icons and i18n), `renderer.tsx` (setup), and, as needed, `contract.ts`, lazy UI, icons and locale files. See [`src/goal`](src/goal) for a shipping example. Another plugin may import only its `contract.ts`, not its implementation.

[`src/renderer.ts`](src/renderer.ts) is the single built-in list. It composes definitions under their IDs and attaches their window entries. The ID becomes `ctx.id` and prefixes commands, panel keys, stored keys and contract IDs. Entries load with the app, so keep them small; load heavy UI with `lazy()` and preload with `onIdle` where appropriate.

To add a built-in:

1. Choose its folder and ID. A later rename requires store, command and panel-key migrations.
2. Define it with `Plugin.define`, declaring its stores, icons and English copy. Use `builtinCatalog` to load other locales lazily.
3. Put shared `Contract` or `Registry` tokens in `contract.ts`, with IDs under the plugin's ID. Provide contracts with `ctx.provide`, contribute with `ctx.add`, and follow another plugin with `ctx.use`.
4. Write a synchronous `Plugin.Setup<typeof definition>` in `renderer.tsx`, and add the entry to `src/renderer.ts` through `compose`.
5. Test pure contract logic beside the code and user-visible behavior in the relevant app keeper suite. Follow the SDK documentation and lint rules in [`AGENTS.md`](AGENTS.md).

## Context and lifetimes

Setup receives the plugin context; components read the same context with `usePlugin<typeof definition>()`. Host APIs are context properties such as `ctx.layout`, `ctx.sessions`, `ctx.screen`, `ctx.storage`, `ctx.system`, `ctx.dialogs`, `ctx.toast` and `ctx.ui`. Registries and contracts are tokens. Host API reads have documented defaults before the interface mounts; writes wait and apply in order, and dialogs opened early show after the first render.

Bind contract components with `bindPlugin` during provider setup so `usePlugin` reads the provider's context. Annotate their props; leave data methods unwrapped.

```tsx
ctx.provide(FileTree, { Tree: bindPlugin((props: FileTreeProps) => <Tree {...props} />) })
```

Registrations are withdrawn with their current Solid owner or the plugin instance. Use `onCleanup` for timers, listeners and other work; setup can return a cleanup. Setup is synchronous: put async work in `createKeyed` or `createLatest`, use `ctx.signal` for cancellation, and after an `await` check the signal before changing state or registering work.

`ctx.use(token)` returns an accessor to `Live<T>`: pending while a provider loads, active with its value and generation, or inactive when disabled or failed. Actions must answer even when a provider is unavailable: only offer them while active or show an unavailable state, never a dead button or endless spinner. `createKeyed` can scope work to an active generation.

## Sessions and panels

Each routed session has a frozen `MountedSession`; moving directories creates a new object with the same key and visit. Rendered panels and slots stay mounted as routes change and receive live getters: read `props.session`, `input.session` or `state.session` where used rather than copying them. Key session state by `session.key`.

The session screen owns the routed workspace files, comments and composer. Panel callbacks receive named inputs including the owning screen; session slots receive it too, but `window.bottom` does not. Render effects use their input screen, not `ctx.screen.current()`, which is published together with `ctx.sessions.current()` after the first screen render and becomes undefined when leaving it. Commands and link handlers read the current screen when they act.

Panel callbacks take named inputs; do not destructure live getters. `fallback: true` opts a tab into selection when the stored selection is unavailable. The host picks an eligible regular tab, then a built-in `first` tab, then a pinned tab. A `transient` tab is a launcher; `closable` only controls its close button. On narrow screens use `background` when the user should remain in place.

## Contributions and UI

Registries include `Command`, `MenuItem`, `Panel`, `SettingsPage`, `Server`, `LinkHandler`, `TitlebarItem`, `ComposerPill`, `CodeBlock`, `CodeBlockAction`, `Slot`, `Style` and `Theme`; see their TSDoc in [`registries.ts`](../plugin/src/gui/registries.ts). Use `ctx.ui` for shared controls. Import plugin CSS with `?inline` and contribute it through `Style`.

Labels must be reactive: contribute an item with a function that reads `ctx.t`, or use getters for stable objects such as panel tabs and settings pages. Count-sensitive copy uses `ctx.plural`. Feature copy belongs in the plugin's `i18n/en.ts`; shared vocabulary can fall back to app keys.

SDK icon fields and `ctx.ui.Icon` accept app icon names or plugin icon names from `ctx.icons`. Keep plugin-specific SVGs in its folder, import them with `?raw` and declare them in `Plugin.define({ icons })`. Draw on the 16px grid with `currentColor`; SVG animation must have a resting first frame for reduced motion. The app icon catalog is generated into the SDK.

The goal plugin declares its own status icons:

<!-- source: src/goal/index.ts -->

```ts
import { Plugin } from "@opencode/plugin/gui"
import en from "./i18n/en"
import active from "./icons/active.svg?raw"
import complete from "./icons/complete.svg?raw"
import paused from "./icons/paused.svg?raw"

// The pill's glyph of each goal status. Each is framed to its 14px ring, the size of a pill's icon, so it draws at
// full size there.
export default Plugin.define({ icons: { active, paused, complete }, i18n: { en } })
```

The browser plugin contributes a link handler for artifact links, leaving ordinary links and alternate clicks to other handlers:

<!-- source: src/browser/renderer.tsx -->

```tsx
import { LinkHandler, type Plugin } from "@opencode/plugin/gui"
import { artifactLink } from "./artifact-link"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  // Only artifact view links need rewriting. Ordinary provider links and Shift clicks fall through.
  ctx.add(LinkHandler, {
    priority: 6,
    match: (link) =>
      link.origin === undefined &&
      !link.alternate &&
      !!link.session &&
      !!artifactLink(link.href, link.session.server.url),
    open(link) {
      const target = link.session && artifactLink(link.href, link.session.server.url)

      if (target?.kind === "external") return ctx.system.openExternal(target.url)
      ctx.toast.show({ variant: "error", title: ctx.t("artifact.unavailable") })
    },
  })
}

export default setup
```

Composer notes can reference subjects outside workspace lines: an empty `comment` attaches only the subject; optional `title` and `subtitle` affect display, not the subject. For selected text, check `screen.composer.quotable()` and call `screen.composer.quote(text)` during the click. It appends editable `> ` lines and focuses the prompt on the next line.

Use `BuiltinSlot` at `session.composer.controls` for desktop controls after the model selectors (`placement: "composer"`) or the model in a subagent's status line (`placement: "subagent"`). Read `input.session` where you use it so the control follows the route. The `contextUsage(input.session)` helper from `@opencode/plugin/gui/builtin` returns the same compact token count as the mobile session tab, or `undefined` when no usage is available.

## Stored state

Declare `Store.global` or `Store.session` in the definition. Global stores load before setup; session stores and runtime-key `ctx.storage.store` values can be undefined until loaded. Updates wait for loading and apply in call order. `update` mutates a draft and returns nothing; use `set` to replace it.

Keys live under `plugin.<id>.<name>`. Use `from` to migrate older homes, newest first. Built-ins can import a slice of an app key with `BuiltinStore` and `{ key, sessions?, pick }`; a pick returns undefined when none of its fields exist. The host imports old `extension.` keys itself. Preserve shipped data when renaming a built-in, including keybind and panel-key migrations. `Storage.remove(key, { from })` prevents an older value being imported again.

## Solid and performance

- Derive values with `createMemo` or plain functions; do not synchronize derived state with effects.
- Use `createKeyed` for external synchronization, `createLatest` for async data that must not suspend on refresh, and `createVisitState` for state reset on a new visit. The lint bans raw effects in plugin source.
- Give each `lazy()` component its own `<Suspense>` boundary. Never read a refetching resource unguarded in render: it can blank the session route and reset timeline scroll.
- Return stable objects from `Panel.list` and reactive contributions. Keep state inside setup, never at module scope.
- Do not add work to timeline rows. The session header is the only timeline slot, apart from code block contributions for explicitly listed languages.
- Follow the app's font, focus, timeline stability, localization and insecure-origin rules in [`packages/app/AGENTS.md`](../app/AGENTS.md).

## Testing

The app component tests exercise the real plugin host and the built-in graph; app e2e keeper suites cover visible behavior. Unit-test pure logic with a contract rather than duplicating those suites. Drive real lifetime and ordering races, including reload during async work and late store loading. SDK typechecks cover declarations and inputs; lint checks SDK documentation and source-marked guide examples. See [`AGENTS.md`](AGENTS.md) for commands and detailed rules.

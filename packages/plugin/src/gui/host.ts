/** Workspace-only API for the browser plugin host. Plugins do not import it directly. */
import type { BuiltinStoreDeclaration } from "./builtin.js"
import type { Cleanup } from "./core.js"
import type { Declarations } from "./declarations.js"

export { Scope } from "./scope.js"

export { DrawerContext, LifetimeContext, liveAccessor, PanelContext, PluginContext } from "./internal.js"

/** A browser plugin as the host runs it: its id, declarations and optional window entry. */
export interface Entry extends Declarations {
  /** Window state, as `Declarations.stores`; a built-in's stores may name older homes in `builtinFrom`. */
  readonly stores?: Readonly<Record<string, BuiltinStoreDeclaration>>
  /**
   * The plugin's id, assigned from its key in `compose`. It prefixes command ids (`<id>.<command>`), panel keys
   * (`<id>:<tab>`), stored keys (`plugin.<id>.<key>`) and contract ids (`<id>` or `<id>.<name>`).
   * The plugin reads it as `ctx.id`.
   */
  readonly id: string
  /** Loads the window setup (`Plugin.Setup<typeof definition>`). */
  readonly windowEntry?: () => Promise<{
    /** The window setup. */
    readonly default: (ctx: never) => Cleanup | void
  }>
}

/**
 * Composes the app's built-in plugins: each built-in's `Plugin.define` declarations and its optional window entry
 * (`windowEntry`), under its id.
 *
 * @param entries - The built-ins by id, in the order the host lists them.
 * @returns The entries, each with its id.
 *
 * @example
 * ```ts
 * export const builtins = compose({ review: { ...review, windowEntry: () => import("./review/renderer") } })
 * ```
 */
export function compose(entries: Readonly<Record<string, Omit<Entry, "id">>>): Entry[] {
  return Object.entries(entries).map(([id, entry]) => ({ ...entry, id }))
}

/**
 * The app-wide name of an icon a plugin declared, `<plugin id>:<name>`, which `ctx.icons` gives the plugin as a
 * `PluginIconName`. Drafts, sent messages and stored layouts keep the name, so the format never changes. No name in
 * the app's icon catalog holds a colon.
 *
 * @param plugin - The plugin's id.
 * @param name - The icon's name in the plugin's `icons`.
 * @returns The name the app's icon component draws the artwork under.
 */
export function pluginIconName(plugin: string, name: string) {
  return `${plugin}:${name}` as const
}

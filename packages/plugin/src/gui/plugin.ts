import type { SetupContext } from "./context.js"
import type { Cleanup } from "./core.js"
import type { Declarations, Icons, Stores } from "./declarations.js"

export type { Cleanup, Declarations }

/**
 * A window setup: the `setup` of `Plugin.define`. `Plugin.Setup<typeof definition>` types one written apart from
 * its declarations, with `ctx.stores` and `ctx.icons` from the declared stores and icons. Runs synchronously under the
 * plugin's Solid owner; return nothing, or a cleanup that runs when the plugin goes away. Put async work in
 * `createKeyed` or `createLatest`, and pass `ctx.signal` or a signal derived from it. The return type rejects async
 * functions and replacement values; the host also rejects a setup that returns a thenable at runtime.
 *
 * @param ctx - The plugin's context, under its Solid owner.
 *
 * @example
 * ```ts
 * export default Plugin.define({
 *   setup(ctx) {
 *     ctx.add(Command, () => ({ id: "settings", title: ctx.t("settings"), run: () => ctx.layout.settings(ctx.id) }))
 *   },
 * })
 * ```
 */
export type Setup<D extends Declarations = Declarations<{}, {}>> = (ctx: SetupContext<D>) => Cleanup | void

/** A browser plugin's declarations and optional window setup. */
export type Definition<S extends Stores = Stores, I extends Icons = Icons> = Declarations<S, I> & {
  /** Runs when the plugin starts in the browser. See `Setup`. */
  readonly setup?: Setup<NoInfer<Declarations<S, I>>>
}

/**
 * Defines a browser plugin. It declares no id: the host assigns it when composing the plugin (`ctx.id`).
 * The window setup's `ctx.stores` and `ctx.icons` are typed from the declared stores and icons.
 *
 * @param plugin - The declarations and the window setup.
 * @returns The same object.
 *
 * @example
 * ```tsx
 * export default Plugin.define({
 *   setup(ctx) {
 *     ctx.add(Command, () => ({ id: "open", title: ctx.t("open"), run: () => ctx.layout.settings(ctx.id) }))
 *   },
 * })
 * ```
 */
export function define<const S extends Stores = {}, const I extends Icons = {}>(
  plugin: Definition<S, I> & { readonly setup: Setup<NoInfer<Declarations<S, I>>> },
): Definition<S, I>
/**
 * Declares a browser plugin without setup, so a setup written in another file is typed from it
 * (`Plugin.Setup<typeof definition>`) and the host can attach the window entry.
 *
 * @param plugin - The declarations.
 * @returns The same object.
 */
export function define<const S extends Stores = {}, const I extends Icons = {}>(
  plugin: Declarations<S, I>,
): Declarations<S, I>
/**
 * Returns the plugin as it is; the overloads above carry its types.
 *
 * @param plugin - The declarations, with an optional window setup.
 * @returns The same object.
 */
export function define(plugin: Definition) {
  return plugin
}

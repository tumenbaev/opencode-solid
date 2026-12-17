import type { Schema } from "effect"

/**
 * Undoes a registration, or tears something down. `ctx.add` and `ctx.provide` return one, and setups can return one.
 * Calling it early withdraws at once; a second call does nothing. When the host runs it, a throw or a rejection is
 * logged and the other cleanups still run.
 */
export type Cleanup = () => void | Promise<void>

/**
 * The operating system reported by the optional `Desktop` capability.
 * - `macos`: macOS.
 * - `windows`: Windows.
 * - `linux`: Linux and every other desktop platform.
 */
export type OS = "macos" | "windows" | "linux"

/** Values a message interpolates: `{{name}}` in a template reads `params.name`. */
export type Params = Record<string, string | number | boolean>

/** One locale's copy: message key to template. Plural keys end in a CLDR category, e.g. `files.one`, `files.other`. */
export type Messages = Readonly<Record<string, string>>

/**
 * A plugin's copy by locale, every locale inline. English fills every key a locale lacks.
 *
 * @example
 * ```ts
 * i18n: { en: { title: "Acme" }, de: { title: "Acme" } }
 * ```
 */
export type Catalog = {
  /** English, the source copy and the fallback for every key. */
  readonly en: Messages
} & {
  readonly [locale: string]: Messages
}

/** The running browser app. */
export interface App {
  /** The app's name, `opencode`, as in a server plugin's `ctx.app.name`. */
  readonly name: string
  /**
   * The app version, e.g. `2.0.20`; `""` if the host reports none, such as in a test fixture.
   */
  readonly version: string
  /**
   * The release channel.
   * - `local`: a build from source, with no channel set.
   * - `dev`: the development channel.
   * - `beta`: the beta channel.
   * - `prod`: the stable release.
   */
  readonly channel: "local" | "dev" | "beta" | "prod"
  /** `web`: the code runs in a browser window. */
  readonly platform: "web"
}

declare const brand: unique symbol

/**
 * A token kind: a typed list that accepts contributions. The plugin or host that owns the registry decides how to
 * use its items; others `ctx.add` to it. Define one with `Registry.define`.
 *
 * @example
 * ```ts
 * export const Badge = Registry.define<{ readonly label: string }>("details.badge")
 * ctx.add(Badge, { label: "New" })
 * ```
 */
export interface Registry<T> {
  /** The token kind. */
  readonly kind: "registry"
  /** The registry's id; contributions are grouped by it. */
  readonly id: string
  /** Carries the item type `T` at compile time only; never set. */
  readonly [brand]?: T
}

/**
 * A token kind: a contract one plugin provides from its window entry and others read with `ctx.use`.
 * Define one with `Contract.define` in the provider's `contract.ts`; its interface does not need a schema.
 *
 * @example
 * ```ts
 * export const FileTree = Contract.define<FileTree, "file.tree">("file.tree")
 * ctx.provide(FileTree, { open: (path) => reveal(path) })
 * ```
 */
export interface Contract<T, Id extends string = string> {
  /** The token kind. */
  readonly kind: "contract"
  /** The contract's id: `<plugin id>` or `<plugin id>.<name>`. */
  readonly id: Id
  /** Carries the contract type `T` at compile time only; never set. */
  readonly [brand]?: T
}

/**
 * A provider as its users see it. The host returns one object per transition, so a reader re-runs only when the
 * provider changes.
 * - `pending`: the provider has not started yet, e.g. while its entry loads or reloads.
 * - `active`: `value` is the contract. `generation` counts activations: a provider that restarts comes back with a
 *   new one.
 * - `inactive`: the provider is gone, and `reason` says why: `disabled` (turned off or absent) or `failed`
 *   (its setup threw).
 *
 * @example
 * ```ts
 * const live = ctx.use(Changes)()
 * if (live.status === "active") live.value.open(session)
 * ```
 */
export type Live<T> =
  | {
      /** The provider has not started yet. */
      readonly status: "pending"
    }
  | {
      /** The provider is running. */
      readonly status: "active"
      /** The provided contract. */
      readonly value: T
      /** Counts activations, starting at 1; each restart brings a new one. */
      readonly generation: number
    }
  | {
      /** The provider is gone. */
      readonly status: "inactive"
      /**
       * Why the provider is gone.
       * - `disabled`: turned off or not composed.
       * - `failed`: its setup threw.
       */
      readonly reason: "disabled" | "failed"
    }

/** A plugin's identity, lifetime, registry contributions and translations, as part of its window context. */
export interface BaseContext {
  /**
   * The plugin's id, assigned by the host when composing it.
   *
   * @example
   * ```ts
   * const key = `${ctx.id}:${tab.id}`
   * ```
   */
  readonly id: string
  /**
   * Aborts when the plugin is disabled, reloaded, or removed, or when the window closes. After an `await`, return if it
   * aborted. There is no Solid owner after an `await`, so listen to the signal for teardown that starts there.
   *
   * @example
   * ```ts
   * const config = await load({ signal: ctx.signal })
   * if (ctx.signal.aborted) return
   * ```
   */
  readonly signal: AbortSignal
  /**
   * Contributes an item that follows reactive state, such as the language: the host re-runs the function when what
   * it reads changes. Return undefined to withdraw the item until it returns one again.
   * The host withdraws it with the current owner (a `createKeyed` run or a component), else with the plugin;
   * made after that owner or the plugin ended, it is withdrawn at once.
   *
   * @param registry - Where the item goes, such as `Command` or `TitlebarItem`.
   * @param item - Returns the item, or undefined for none.
   * @returns Withdraws the item early.
   *
   * @example
   * ```ts
   * ctx.add(Command, () => ({ id: "toggle", title: ctx.t("toggle"), run: toggle }))
   * ctx.add(TitlebarItem, () => (shown() ? pill : undefined))
   * ```
   */
  add<T>(registry: Registry<T>, item: () => T | undefined): Cleanup
  /**
   * Contributes a fixed item to a registry. The host withdraws it with the current owner (a `createKeyed` run or a
   * component), else with the plugin; made after that owner or the plugin ended, it is withdrawn at once. Use the
   * function form for an item whose labels follow the language.
   *
   * @param registry - Where the item goes, such as `Command` or `Style`.
   * @param item - The item.
   * @returns Withdraws the item early.
   *
   * @example
   * ```ts
   * ctx.add(Style, css)
   * ```
   */
  add<T>(registry: Registry<T>, item: T): Cleanup
  /**
   * The items every plugin contributed to a registry, in contribution order. Reactive. Use it for a
   * registry your plugin owns.
   *
   * @param registry - The registry to read.
   *
   * @example
   * ```ts
   * const badges = () => ctx.list(Badge)
   * ```
   */
  list<T>(registry: Registry<T>): readonly T[]
  /**
   * Translates a key from the plugin's catalog in the current locale, then from the app's shared keys
   * (`common.*`). Reactive. Returns the key itself when no catalog has it.
   *
   * @param key - The message key.
   * @param params - Values for the template's `{{name}}` placeholders.
   *
   * @example
   * ```ts
   * ctx.t("title")
   * ```
   */
  t(key: string, params?: Params): string
  /**
   * Translates a count-sensitive message: reads `<key>.<category>` for the locale's plural category of `count`, then
   * `<key>.other`. `{{count}}` is set for you.
   *
   * @param key - The base key, without the category.
   * @param count - The number that picks the category.
   * @param params - Other placeholders.
   *
   * @example
   * ```ts
   * ctx.plural("files", 3) // "3 files" from { "files.one": "{{count}} file", "files.other": "{{count}} files" }
   * ```
   */
  plural(key: string, count: number, params?: Params): string
}

/**
 * An older home of a stored value, imported once into a store that has no value yet: a stored key of the same
 * storage, such as the key of a store the plugin renamed, e.g. `"plugin.acme.settings"`. Where `from` takes a list,
 * it names several older homes, newest first, and the first that holds a value is imported. The older home keeps its
 * copy until the store is removed.
 *
 * @example
 * ```ts
 * Store.global(Prefs, { expanded: true }, ["plugin.acme.settings.v2", "plugin.acme.settings"])
 * ```
 */
export type StoreFrom = string

type StoreSchema = Schema.ConstraintCodec<object, unknown>

/** A store a plugin declares in `Plugin.define({ stores })`. Build one with `Store.global` or `Store.session`. */
export interface StoreDeclaration<
  S extends StoreSchema = StoreSchema,
  Scope extends "global" | "session" = "global" | "session",
> {
  /**
   * Where the value lives.
   * - `global`: one value for the app, loaded before setup.
   * - `session`: one value per session, loaded when the session mounts.
   */
  readonly scope: Scope
  /**
   * Decodes the stored JSON; an object schema. A field of a plain struct that is missing or fails to decode takes its
   * `initial` value; a value that fails as a whole reads as `initial`.
   */
  readonly schema: S
  /** The value before anything is stored, and after `Storage.remove`. */
  readonly initial: S["Type"]
  /** Older homes the value is imported from once. See `StoreFrom`. */
  readonly from?: StoreFrom | readonly StoreFrom[]
}

/**
 * Declares window state. The store's name in `stores` is its key, stored as `plugin.<id>.<name>`. The host loads global
 * stores before setup, and session stores when their session mounts. Use `ctx.storage.store` for runtime keys.
 *
 * @example
 * ```ts
 * stores: {
 *   prefs: Store.global(Prefs, { shown: true }, "plugin.acme.settings"),
 *   view: Store.session(View, { open: [] }),
 * }
 * ```
 */
export const Store = {
  /**
   * One value for the app. The host loads every global store before setup, so `ctx.stores.name.value` is never
   * undefined. A load that fails fails the plugin's setup.
   *
   * @param schema - Decodes the stored JSON; an object schema.
   * @param initial - The value before anything is stored.
   * @param from - Older homes to import the value from once.
   */
  global: <S extends StoreSchema>(
    schema: S,
    initial: NoInfer<S["Type"]>,
    from?: StoreFrom | readonly StoreFrom[],
  ): StoreDeclaration<S, "global"> => ({
    scope: "global",
    schema,
    initial,
    from,
  }),
  /**
   * One value per session. The host starts loading it when the session mounts, before its regions render;
   * `ctx.stores.name(session).value` is undefined until then and while the session's location is unknown.
   *
   * @param schema - Decodes the stored JSON; an object schema.
   * @param initial - The value before anything is stored.
   * @param from - Older homes to import the value from once.
   */
  session: <S extends StoreSchema>(
    schema: S,
    initial: NoInfer<S["Type"]>,
    from?: StoreFrom | readonly StoreFrom[],
  ): StoreDeclaration<S, "session"> => ({ scope: "session", schema, initial, from }),
}

/**
 * Stored state. `V` is the value's type while it may still be loading. Global declared stores use `T`, so `value`
 * is never undefined.
 *
 * @example
 * ```ts
 * const prefs = ctx.stores.prefs
 * prefs.update((draft) => { draft.shown = !draft.shown })
 * prefs.set({ shown: true })
 * ```
 */
export interface Persisted<T, V = T | undefined> {
  /** The stored value; undefined until it has loaded. Reactive. */
  readonly value: V
  /** The stored value has loaded. Reactive. */
  ready(): boolean
  /**
   * Mutates a deep-mutable draft, even when the schema's fields are readonly. Return nothing or `undefined`;
   * returning a replacement is a compile error and throws at runtime. Use `set` to replace the value.
   * Waits for load and applies in call order with `set`.
   *
   * @param mutate - Edits a draft of the current value in place.
   */
  update(
    mutate: (
      /** A deep-mutable copy of the current value; edit it in place. */
      draft: Mutable<T>,
    ) => undefined,
  ): void
  /**
   * Replaces the stored value. Waits for load and applies in call order with `update`.
   *
   * @param next - The complete next value, typed by the store's schema.
   */
  set(next: T): void
}

/** A stored value's writable draft, recursively removing readonly fields and collection entries. */
export type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T

/** The stores a definition declares; `{}` when it declares none. */
export type DeclaredStores<D> = D extends { readonly stores?: infer M }
  ? M extends Readonly<Record<string, StoreDeclaration>>
    ? M
    : {}
  : {}

declare const pluginIcon: unique symbol

/**
 * The name of an icon a plugin declared in `Plugin.define({ icons })`, from that plugin's `ctx.icons`. Every SDK icon
 * field and `ctx.ui.Icon` takes it, as they take the name of one of the app's own icons. It is a string,
 * `<plugin id>:<name>`, so the host stores and sends it like any name: a composer note keeps it with the draft and the
 * sent message. Read it from `ctx.icons` where you use it; do not write it by hand. While the plugin that declared the
 * icon is not active, the icon draws nothing and keeps its size.
 *
 * @example
 * ```ts
 * const icon: PluginIconName = ctx.icons.logo
 * ```
 */
export type PluginIconName = string & {
  /** Marks a name that came from `ctx.icons` at compile time only; never set. */
  readonly [pluginIcon]: true
}

/** The icons a definition declares; `{}` when it declares none. */
export type DeclaredIcons<D> = D extends { readonly icons?: infer M }
  ? M extends Readonly<Record<string, string>>
    ? M
    : {}
  : {}

/**
 * Defines registries.
 *
 * @example
 * ```ts
 * export const Badge = Registry.define<{ readonly label: string }>("details.badge")
 * ```
 */
export const Registry = {
  /**
   * Creates a registry token.
   *
   * @param id - The registry's id; start it with your plugin's id.
   */
  define: <T>(id: string): Registry<T> => ({ kind: "registry", id }),
}

/**
 * Defines in-process contracts.
 *
 * @example
 * ```ts
 * export const Changes = Contract.define<Changes, "review.changes">("review.changes")
 * ```
 */
export const Contract = {
  /**
   * Creates a contract token.
   *
   * @param id - The contract's id: your plugin's id, or `<id>.<name>`. Only that plugin may provide it.
   */
  define: <T, const Id extends string>(id: Id): Contract<T, Id> => ({ kind: "contract", id }),
}

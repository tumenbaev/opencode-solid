import { Schema } from "effect"
import { createMemo, untrack } from "solid-js"
import { produce, unwrap } from "solid-js/store"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import type { Platform } from "@/runtime/platform/platform"
import {
  AUTO_ARCHIVES,
  DEFAULT_NAVIGATION,
  GROUP_BYS,
  ITEM_FORMS,
  NAVIGATION_MODES,
  ROW_ACTIONS,
  ROW_DETAILS,
  ROW_ITEMS,
  SHOW_DAYS,
  SHOW_WINDOWS,
  TAB_POSITIONS,
  type NavigationSettings,
} from "@/shell/navigation/model"
import { normalizeLayout } from "@/shell/navigation/row-layout"
import { seedNavigation, usesCustomSidebar, type LegacyNavigation } from "@/shell/navigation/seed"
import type { Settings, settingsSchema } from "./model"

export type TabLayout = "horizontal" | "vertical"

const rowItemsSchema = Persistence.array(Schema.Literals(ROW_ITEMS))

// Every field decodes on its own, so a bad value falls back without resetting the rest of the profile.
export const navigationSchema = Persistence.struct({
  // Only an old profile can contain the switch. Ignore preferences saved while it was off.
  enabled: Persistence.optional(Schema.Boolean),
  // Storage-only evidence for the independent pin and tab group migration. This is not a preference.
  seeded: Persistence.optional(Schema.Boolean),
  mode: Persistence.optional(Schema.Literals(NAVIGATION_MODES)),
  tabPosition: Persistence.optional(Schema.Literals(TAB_POSITIONS)),
  // "manual" was a Group by choice before groups always showed first; it reads as Don't group.
  groupBy: Persistence.optional(Schema.Literals([...GROUP_BYS, "manual"])),
  rowDetails: Persistence.optional(Schema.Literals(ROW_DETAILS)),
  rowLayout: Persistence.optional(
    Persistence.struct({
      line1: rowItemsSchema,
      line2: rowItemsSchema,
      line3: Persistence.optional(rowItemsSchema),
      hidden: rowItemsSchema,
      forms: Persistence.struct({
        branch: Schema.Literals(ITEM_FORMS),
        worktree: Persistence.optional(Schema.Literals(ITEM_FORMS)),
        server: Schema.Literals(ITEM_FORMS),
        projectName: Persistence.optional(Schema.Literals(ITEM_FORMS)),
      }),
    }),
  ),
  // "5", "10" and "30" were counts before Show became a time window; they read as Last 7 days.
  show: Persistence.optional(Schema.Literals([...SHOW_WINDOWS, "5", "10", "30"])),
  showDays: Persistence.optional(Schema.Number),
  rowActions: Persistence.optional(Persistence.array(Schema.Literals(ROW_ACTIONS))),
  subagents: Persistence.optional(Schema.Boolean),
  archived: Persistence.optional(Schema.Boolean),
  runningAtBottom: Persistence.optional(Schema.Boolean),
  autoArchive: Persistence.optional(Schema.Literals(AUTO_ARCHIVES)),
})

// Only these legacy Customize choices have equivalents in Navigation. Keep the others intact on read.
const sidebarViewSchema = Persistence.legacy({
  grouping: Persistence.optional(Schema.Literals(["none", "project", "server-project", "server"])),
  show: Persistence.optional(Persistence.legacy({ subagents: Persistence.optional(Schema.Boolean) })),
})

function clampDays(days: number | undefined) {
  if (days === undefined || !Number.isFinite(days)) return SHOW_DAYS.default

  return Math.min(SHOW_DAYS.max, Math.max(SHOW_DAYS.min, Math.round(days)))
}

function activeProfile(stored: Settings["navigation"]) {
  if (!stored || stored.enabled === false) return false

  return Object.entries(stored).some(([key, value]) => key !== "seeded" && value !== undefined)
}

// Partial profiles from the experiment used different defaults for these fields.
const EXPERIMENT_DEFAULTS: NavigationSettings = {
  ...DEFAULT_NAVIGATION,
  mode: "sessions",
  tabPosition: "side",
  show: "week",
  rowActions: ["archive"],
}

/** Prefer an active profile; only derive from legacy layout preferences when there isn't one. */
export function resolveNavigation(stored: Settings["navigation"], legacy: LegacyNavigation = {}): NavigationSettings {
  if (!stored || !activeProfile(stored)) return seedNavigation(legacy)

  const defaults = stored.enabled ? EXPERIMENT_DEFAULTS : DEFAULT_NAVIGATION
  const { show = defaults.show, rowActions = defaults.rowActions } = stored

  return {
    mode: stored.mode ?? defaults.mode,
    tabPosition: stored.tabPosition ?? defaults.tabPosition,
    groupBy: stored.groupBy === "manual" ? "none" : (stored.groupBy ?? defaults.groupBy),
    rowDetails: stored.rowDetails ?? defaults.rowDetails,
    rowLayout: stored.rowLayout && normalizeLayout(stored.rowLayout),
    show: show === "5" || show === "10" || show === "30" ? "week" : show,
    showDays: clampDays(stored.showDays),
    rowActions: ROW_ACTIONS.filter((action) => rowActions.includes(action)),
    subagents: stored.subagents ?? defaults.subagents,
    archived: stored.archived ?? defaults.archived,
    runningAtBottom: stored.runningAtBottom ?? defaults.runningAtBottom,
    autoArchive: stored.autoArchive ?? defaults.autoArchive,
  }
}

export function createNavigationSettings(
  [store, setStore, , settingsReady]: ReturnType<typeof persisted<typeof settingsSchema>>,
  platform: Platform,
) {
  const [customize, , , customizeReady] = persisted(Persist.global("sidebar.view"), sidebarViewSchema, {}, platform)
  const legacy = createMemo(() => ({
    sidebarOrganize: store.general?.sidebarOrganize,
    tabLayout: store.appearance?.tabLayout,
    prototypeNavigation: store.appearance?.navigation,
    prototypeGrouping: store.appearance?.tabGrouping,
    customize,
  }))
  const loaded = createMemo(
    () => settingsReady() && (activeProfile(store.navigation) || !usesCustomSidebar(legacy()) || customizeReady()),
  )
  const ready = Object.assign(loaded, {
    promise: settingsReady.promise?.then(() => (untrack(loaded) ? undefined : customizeReady.promise)),
  })
  const get = createMemo(() => (ready() ? resolveNavigation(store.navigation, legacy()) : DEFAULT_NAVIGATION))

  return {
    ready,
    get,
    set(value: Partial<NavigationSettings>) {
      if (!untrack(ready)) return

      // Materialize the resolved profile at the first edit. Replace it whole, including removing the old switch,
      // so edits don't revive a disabled profile or re-derive the layout from legacy settings.
      const next = structuredClone(unwrap({ ...untrack(get), ...value }))
      setStore(
        produce((draft) => {
          draft.navigation = draft.navigation?.seeded ? { ...next, seeded: true } : next
        }),
      )
    },
    tabLayout: createMemo(
      (): TabLayout => (get().mode === "tabs" && get().tabPosition === "top" ? "horizontal" : "vertical"),
    ),
    /** Sessions puts Search on Home instead of in the sidebar. */
    homeSearch: createMemo(() => get().mode === "sessions"),
  }
}

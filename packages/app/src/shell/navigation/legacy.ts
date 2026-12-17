import { Schema } from "effect"
import { createEffect, on } from "solid-js"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { useSettings } from "@/settings/model"
import { useTabs } from "@/shell/tabs/tabs"
import { usePins } from "@/shell/titlebar/pinned-area"
import { GROUP_COLORS } from "./model"
import type { NavigationGroupsStore } from "./groups"
import { migratePins, migrateTabGroups } from "./migrate"

// Leave unrelated fields intact when persistence normalizes these old stores.
const TabGroupsSchema = Persistence.legacy({
  manualGroups: Persistence.optional(
    Persistence.array(
      Persistence.legacy({ id: Schema.String, name: Schema.String, color: Schema.Literals(GROUP_COLORS) }),
    ),
  ),
  manualAssignments: Persistence.optional(Persistence.record(Schema.String)),
})

const RecentSchema = Persistence.legacy({ pins: Persistence.optional(Persistence.array(Schema.String)) })
const MarkerSchema = Persistence.struct({ done: Schema.Boolean })

/** Call once under Tabs and PinsProvider, with the titlebar's shared navigation groups store. */
export function createNavigationMigration(groups: NavigationGroupsStore) {
  const settings = useSettings()
  const tabs = useTabs()
  const pins = usePins()
  const [oldGroups, , , oldGroupsReady] = persisted(Persist.window("tabs.groups"), TabGroupsSchema, {})
  const [recent, , , recentReady] = persisted(Persist.global("sidebar.recent"), RecentSchema, {})
  const [globalMarker, setGlobalMarker, , globalReady] = persisted(
    { ...Persist.global("navigation.legacy-migrated"), sync: true },
    MarkerSchema,
    { done: false },
  )
  const [windowMarker, setWindowMarker, , windowReady] = persisted(
    Persist.window("navigation.legacy-migrated"),
    MarkerSchema,
    { done: false },
  )

  const loaded = () =>
    tabs.ready() &&
    pins.ready() &&
    groups.ready() &&
    oldGroupsReady() &&
    recentReady() &&
    globalReady() &&
    windowReady() &&
    settings.ready()

  const migrate = () => {
    const current = groups.state()
    const manual = windowMarker.done ? current : migrateTabGroups(oldGroups, tabs.store, current)
    const moved = globalMarker.done
      ? { pins: pins.state, groups: manual }
      : migratePins(recent.pins ?? [], pins.state, manual)

    if (moved.groups !== current) groups.importGroups(moved.groups)
    if (moved.pins !== pins.state) pins.importPins(moved.pins)
  }

  createEffect(
    on(loaded, (ready) => {
      if (!ready || (globalMarker.done && windowMarker.done)) return
      // The experiment already migrated its sources. Never resurrect later removals.
      if (!settings.current.navigation?.seeded) migrate()
      if (!globalMarker.done) setGlobalMarker("done", true)
      if (!windowMarker.done) setWindowMarker("done", true)
    }),
  )

  // Never auto-archive before every pin and open tab is accounted for.
  return () => loaded() && globalMarker.done && windowMarker.done
}

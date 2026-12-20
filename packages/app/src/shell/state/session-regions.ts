import { untrack, type Accessor } from "solid-js"
import { produce } from "solid-js/store"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { useSettings } from "@/settings/model"
import { TabStorage } from "@/shell/tabs/schema"
import { sessionWindowKey } from "@/shell/routes/session"
import type { ServerConnection } from "@/runtime/server/registry"
import { pruneSessionKeys } from "./helpers"
import type { SessionPane } from "./session-tabs"

type Size = "sessionWidth" | "bottomHeight" | "splitRatio"

// The split pane shares the side region's visibility.
const regionOf = (pane: SessionPane) => (pane === "split" ? "side" : pane)

/** Window-local layout belongs to the root session, whether or not it has a navigation tab. */
export function createSessionRegions(max: number, openTabs: Accessor<((key: string) => boolean) | undefined>) {
  const settings = useSettings()
  // Keep the original storage names and encoding so existing layouts survive the navigation change.
  const [store, setStore] = persisted(Persist.window("tabs.panes"), TabStorage.Regions, {})
  const [shared, setShared] = persisted(Persist.window("tabs.panes.shared"), TabStorage.SharedSide, {})
  const used = new Map<string, number>()

  const remove = (keys: string[]) => {
    if (!keys.length) return
    setStore(
      produce((draft) => {
        for (const key of keys) {
          delete draft[key]
          used.delete(key)
        }
      }),
    )
  }

  const write = (key: string, patch: (typeof TabStorage.Regions.Type)[string]) => {
    const fresh = !store[key]
    used.set(key, Date.now())
    setStore(key, patch)
    // Only prune on insertion, never on resize or before we know which sessions are open.
    if (!fresh) return
    const open = untrack(openTabs)
    if (open) remove(pruneSessionKeys({ keep: key, max, used, view: Object.keys(store), tabs: [], open }))
  }

  return {
    opened(key: string | undefined, pane: SessionPane) {
      if (!key) return false
      const region = regionOf(pane)
      if (region === "side" && settings.general.sharedSidePanel()) return shared.opened ?? false
      // A bottom pane with content is shown until explicitly hidden.
      return store[key]?.[region] ?? region === "bottom"
    },
    setOpened(key: string | undefined, pane: SessionPane, opened: boolean) {
      if (!key) return
      const region = regionOf(pane)
      if (region === "side" && settings.general.sharedSidePanel()) return setShared("opened", opened)
      if (store[key]?.[region] !== opened) write(key, { [region]: opened })
    },
    size(key: string | undefined, size: Size) {
      return key ? store[key]?.[size] : undefined
    },
    resize(key: string | undefined, size: Size, value: number) {
      if (key && store[key]?.[size] !== value) write(key, { [size]: value })
    },
    remove(server: ServerConnection.Key, ids: string[]) {
      remove(ids.map((id) => sessionWindowKey(server, id)).filter((key) => store[key]))
    },
  }
}

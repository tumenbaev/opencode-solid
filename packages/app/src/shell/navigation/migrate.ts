import { ServerKey } from "@/runtime/server/persistence"
import { splitRecentSessionKey } from "@/shell/state/session-preference-keys"
import { pinKey, pinnedRefs, type PinItem, type PinsState } from "@/shell/tabs/pins"
import { tabKey, type Tab } from "@/shell/tabs/tabs"
import { navigationKey, type NavigationGroup, type NavigationGroups, type NavigationKey } from "./model"

type Member = { key: NavigationKey; group: string }

export type LegacyTabGroups = {
  manualGroups?: NavigationGroup[]
  manualAssignments?: Record<string, string>
}

/** The window's manual tab groups into `navigation.groups`. Groups and memberships already there win. */
export function migrateTabGroups(old: LegacyTabGroups, tabs: Tab[], current: NavigationGroups) {
  const groups = old.manualGroups ?? []
  const ids = new Set(groups.map((group) => group.id))

  const members = tabs.flatMap((tab): Member[] => {
    if (tab.type !== "session") return []

    const group = old.manualAssignments?.[tabKey(tab)]

    return group !== undefined && ids.has(group) ? [{ key: navigationKey(tab.server, tab.sessionId), group }] : []
  })

  return addMembers(current, groups, members)
}

/**
 * Old folders remain readable as flat pins. Copy their membership into manual groups and append Recent's pins.
 */
export function migratePins(oldRecent: readonly string[], pins: PinsState, groups: NavigationGroups) {
  const folders = pins.items.filter((item) => item.type === "group")

  const members = folders.flatMap((folder) =>
    folder.sessions.map((session) => ({ key: navigationKey(session.server, session.sessionId), group: folder.id })),
  )

  const pinned = new Set(pinnedRefs(pins).map(pinKey))

  const recent = oldRecent.flatMap((key): PinItem[] => {
    const ref = splitRecentSessionKey(key)

    if (!ref?.server || !ref.sessionID) return []

    const item: PinItem = { type: "session", server: ServerKey.make(ref.server), sessionId: ref.sessionID }

    if (pinned.has(pinKey(item))) return []
    pinned.add(pinKey(item))

    return [item]
  })

  return {
    pins: recent.length === 0 ? pins : { ...pins, items: [...pins.items, ...recent] },
    groups: addMembers(groups, folders, members),
  }
}

/**
 * Adds memberships for sessions in no group yet, the groups they need that `current` lacks (in `source` order), and
 * their keys at the end of `order`. Existing groups and memberships win; groups nobody joins are not added.
 */
function addMembers(current: NavigationGroups, source: NavigationGroup[], members: Member[]): NavigationGroups {
  // Keep the first group and position for each session.
  const added = new Map<NavigationKey, string>()
  for (const { key, group } of members) {
    if (current.membership[key] === undefined && !added.has(key)) added.set(key, group)
  }

  if (added.size === 0) return current

  const used = new Set(added.values())
  const known = new Set(current.groups.map((group) => group.id))
  const ordered = new Set(current.order)
  const keys = [...added.keys()].filter((key) => !ordered.has(key))
  const groups = source
    .filter(({ id }) => used.has(id) && !known.has(id))
    .map(({ id, name, color }) => ({ id, name, color }))

  return {
    groups: [...current.groups, ...groups],
    membership: { ...current.membership, ...Object.fromEntries(added) },
    order: [...current.order, ...keys],
  }
}

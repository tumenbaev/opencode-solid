import { Schema } from "effect"
import { Persistence } from "@/runtime/persistence/schema"
import { GROUP_COLORS, navigationKey } from "@/shell/navigation/model"
import { ServerKey } from "./schema"

const SessionRef = Persistence.struct({ server: ServerKey, sessionId: Schema.String })

const PinnedSession = Persistence.struct({
  type: Schema.Literal("session"),
  server: ServerKey,
  sessionId: Schema.String,
})

/** Legacy folders still supply flat pins after their membership migrates to navigation groups. */
const PinnedGroup = Persistence.struct({
  type: Schema.Literal("group"),
  id: Schema.String,
  name: Schema.String,
  color: Schema.Literals(GROUP_COLORS),
  sessions: Persistence.array(SessionRef),
})

export const PinsStateSchema = Persistence.struct({
  items: Persistence.array(Schema.Union([PinnedSession, PinnedGroup])),
  collapsed: Persistence.record(Schema.Boolean),
})

export type PinsState = typeof PinsStateSchema.Type

export type PinRef = typeof SessionRef.Type

export type PinItem = PinsState["items"][number]

export const EMPTY_PINS: PinsState = { items: [], collapsed: {} }

export const pinKey = (ref: PinRef) => navigationKey(ref.server, ref.sessionId)

const same = (a: PinRef, b: PinRef) => a.server === b.server && a.sessionId === b.sessionId

export function isPinned(state: PinsState, ref: PinRef) {
  return state.items.some((item) =>
    item.type === "session" ? same(item, ref) : item.sessions.some((session) => same(session, ref)),
  )
}

/** Every pinned session in display order, groups included. */
export function pinnedRefs(state: PinsState): PinRef[] {
  return state.items.flatMap((item) =>
    item.type === "session" ? [{ server: item.server, sessionId: item.sessionId }] : item.sessions,
  )
}

export function pin(state: PinsState, ref: PinRef): PinsState {
  if (isPinned(state, ref)) return state

  return { ...state, items: [...state.items, { type: "session", server: ref.server, sessionId: ref.sessionId }] }
}

/** Unpins a session wherever it is. A group left empty goes away. */
export function unpin(state: PinsState, ref: PinRef): PinsState {
  return prunePins(state, (session) => same(session, ref))
}

/** Drops pins whose sessions are gone. */
export function prunePins(state: PinsState, missing: (ref: PinRef) => boolean): PinsState {
  const gone = new Set(pinnedRefs(state).filter(missing).map(pinKey))
  if (!gone.size) return state

  const items = state.items.flatMap((item): PinItem[] => {
    if (item.type === "session") return gone.has(pinKey(item)) ? [] : [item]
    const sessions = item.sessions.filter((session) => !gone.has(pinKey(session)))

    return sessions.length ? [{ ...item, sessions }] : []
  })
  const ids = new Set(items.flatMap((item) => (item.type === "group" ? [item.id] : [])))
  const collapsed = Object.fromEntries(Object.entries(state.collapsed).filter(([id]) => ids.has(id)))

  return { items, collapsed }
}

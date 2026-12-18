import { Schema } from "effect"

const STORAGE_KEY = "opencode.timeline.reading-position.v1"
const MAX_ENTRIES = 200
const Key = Schema.NonEmptyString.check(Schema.isMaxLength(4096))
const Entry = Schema.Struct({
  sessionKey: Key,
  key: Key,
  messageID: Key,
  offset: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
})
const isEntry = Schema.is(Entry)

/** The row at the reading edge, and how far into it the reader scrolled. */
export type ReadingPosition = Omit<typeof Entry.Type, "sessionKey">

// Retry only our own changes, including deletions. Other windows keep writing while storage is full.
const pending = new Map<string, typeof Entry.Type | undefined>()

function entries() {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")
    return Array.isArray(value) ? value.slice(-MAX_ENTRIES).filter(isEntry) : []
  } catch {
    return []
  }
}

export function readReadingPosition(sessionKey: string): ReadingPosition | undefined {
  const entry = pending.has(sessionKey)
    ? pending.get(sessionKey)
    : entries().findLast((item) => item.sessionKey === sessionKey)

  if (entry) return { key: entry.key, messageID: entry.messageID, offset: entry.offset }
}

export function writeReadingPosition(sessionKey: string, position: ReadingPosition | undefined): void {
  const entry = position && { ...position, sessionKey }

  if (entry && !isEntry(entry)) return
  const saved = entries()

  if (!entry && !pending.has(sessionKey) && !saved.some((item) => item.sessionKey === sessionKey)) return

  pending.delete(sessionKey)
  pending.set(sessionKey, entry)

  if (pending.size > MAX_ENTRIES) pending.delete(pending.keys().next().value!)

  const next = saved.filter((item) => !pending.has(item.sessionKey))

  for (const change of pending.values()) if (change) next.push(change)

  try {
    if (next.length === 0) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(-MAX_ENTRIES)))
    pending.clear()
  } catch {
    // Keep the changes in memory for this window.
  }
}

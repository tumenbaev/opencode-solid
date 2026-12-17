import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { ServerConnection } from "@/runtime/server/registry"
import { EMPTY_PINS, isPinned, pin, pinnedRefs, PinsStateSchema, prunePins, unpin, type PinRef } from "./pins"

const server = ServerConnection.Key.make("http://127.0.0.1:4096")
const ref = (sessionId: string): PinRef => ({ server, sessionId })

const legacy = {
  items: [
    { type: "session" as const, ...ref("a") },
    { type: "group" as const, id: "g", name: "Folder", color: "blue" as const, sessions: [ref("b"), ref("c")] },
    { type: "session" as const, ...ref("d") },
  ],
  collapsed: { g: true },
}

describe("pins", () => {
  test("legacy folders decode and flatten in display order even when collapsed", () => {
    const state = Schema.decodeUnknownSync(PinsStateSchema)(legacy)
    expect(pinnedRefs(state)).toEqual([ref("a"), ref("b"), ref("c"), ref("d")])
    expect(isPinned(state, ref("b"))).toBe(true)
    expect(pin(state, ref("b"))).toBe(state)
  })

  test("unpin and prune remove legacy folder members and discard empty folders", () => {
    const one = unpin(legacy, ref("b"))
    expect(pinnedRefs(one)).toEqual([ref("a"), ref("c"), ref("d")])
    expect(one.collapsed).toEqual({ g: true })
    const pruned = prunePins(one, (item) => item.sessionId === "c" || item.sessionId === "d")
    expect(pruned.items).toEqual([{ type: "session", ...ref("a") }])
    expect(pruned.collapsed).toEqual({})
    expect(unpin(pruned, ref("missing"))).toBe(pruned)
    expect(prunePins(pruned, () => false)).toBe(pruned)
  })

  test("pin adds a loose session only once", () => {
    const state = pin(EMPTY_PINS, ref("a"))
    expect(pinnedRefs(state)).toEqual([ref("a")])
    expect(pin(state, ref("a"))).toBe(state)
  })
})

import { describe, expect, test } from "bun:test"
import { pasteMenu, pasteMoved, pastePress, transitionPaste, type PasteEvent, type PasteState } from "./paste-machine"

const replay = (events: readonly PasteEvent[], state: PasteState = { type: "idle" }) =>
  events.reduce(transitionPaste, state)

describe("terminal paste machine", () => {
  test("a hold within slop opens at the press point; movement or early release cancels it", () => {
    const attempt = Symbol()
    const point = { x: 10, y: 20 }
    const pressing = replay([{ type: "down", point, attempt }])

    expect(pastePress(pressing)).toEqual({ type: "pressing", point, attempt })
    expect(pasteMoved(pressing, 16, 24)).toBe(false)
    expect(pasteMoved(pressing, 17, 25)).toBe(true)
    const menu = transitionPaste(pressing, { type: "held", attempt })
    expect(pasteMenu(menu)).toEqual(point)
    expect(pasteMoved(menu, 100, 100)).toBe(false)

    for (const type of ["dismiss", "release"] as const) {
      const cancelled = transitionPaste(pressing, { type })
      expect(cancelled).toEqual({ type: "idle" })
      expect(transitionPaste(cancelled, { type: "held", attempt })).toBe(cancelled)
    }
  })

  test("dismissal invalidates a stale hold even after a new press", () => {
    const old = Symbol()
    const current = Symbol()
    const point = { x: 3, y: 4 }
    const pressing = replay([
      { type: "down", point, attempt: old },
      { type: "dismiss" },
      { type: "down", point, attempt: current },
    ])

    expect(transitionPaste(pressing, { type: "held", attempt: old })).toBe(pressing)
    expect(pasteMenu(transitionPaste(pressing, { type: "held", attempt: current }))).toEqual(point)
  })

  test("dismissed clipboard reads cannot finish a new read; duplicates complete only once", () => {
    const hold = Symbol()
    const old = Symbol()
    const current = Symbol()
    const point = { x: 1, y: 2 }
    const open: PasteEvent[] = [
      { type: "down", point, attempt: hold },
      { type: "held", attempt: hold },
    ]
    const reading = replay([
      ...open,
      { type: "paste", attempt: old },
      { type: "dismiss" },
      ...open,
      { type: "paste", attempt: current },
    ])

    expect(reading).toEqual({ type: "reading", attempt: current })
    expect(transitionPaste(reading, { type: "paste", attempt: Symbol() })).toBe(reading)
    expect(transitionPaste(reading, { type: "read", attempt: old })).toBe(reading)
    // Timeout and clipboard completion both send read; whichever arrives first wins.
    const done = transitionPaste(reading, { type: "read", attempt: current })
    expect(done).toEqual({ type: "idle" })
    expect(transitionPaste(done, { type: "read", attempt: current })).toBe(done)
  })
})

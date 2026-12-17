import { describe, expect, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client/promise"
import { labTool } from "../lab/current-session-scenarios"
import { timelinePresets, type TimelineDetail } from "./detail"
import { placeFactOf, type PlaceFact } from "./facts"
import { place, placeContent, placeNotice, placer } from "./place"

const preset = (id: string) => timelinePresets.find((item) => item.id === id)!.value

const custom = (overrides: Partial<TimelineDetail>): TimelineDetail => ({ ...preset("detailed"), ...overrides })

const call = (overrides: Partial<PlaceFact>): PlaceFact => ({
  ...placeFactOf(labTool("c", "custom", "completed", {})),
  ...overrides,
})

describe("place", () => {
  test("places by index, so facts sharing an id each keep their own commentary", () => {
    const placed = place(
      [
        { kind: "text", id: "a" },
        { kind: "text", id: "a" },
      ],
      custom({ commentary: { placement: "grouped" } }),
      [true, false],
    )

    expect(placed.map((item) => [item.category, item.group])).toEqual([
      ["commentary", "context"],
      [undefined, "part"],
    ])
  })

  test("commentary follows the commentary setting", () => {
    const text = [{ kind: "text" as const }]

    const placement = (detail: TimelineDetail) => place(text, detail, [true])[0]!.placement

    expect(placement(custom({ commentary: { placement: "grouped" } }))).toBe("grouped")
    expect(placement(custom({ commentary: { placement: "hidden" } }))).toBe("hidden")
    expect(place(text, custom({}))[0]).toEqual({ placement: "separate", group: "part", opens: false })
  })

  test("thoughts follow the thinking setting, and start collapsed", () => {
    const detail = custom({ thinking: { placement: "grouped", details: "expanded" } })

    expect(place([{ kind: "thought" }], detail)[0]).toEqual({
      category: "thinking",
      placement: "grouped",
      group: "context",
      opens: false,
    })
  })

  test("failures remain visible without changing grouping or opening rules", () => {
    const failed = call({ status: "error", failed: true })
    for (const id of ["quiet", "text-only"]) {
      expect(place([failed, call({})], preset(id)).map((item) => item.placement)).toEqual(["separate", "hidden"])
    }

    expect(place([failed], custom({ tools: { placement: "grouped" } }))[0]).toMatchObject({
      placement: "grouped",
      group: "context",
      opens: false,
    })
    expect(
      place(
        [call({ name: "shell", tool: "shell", mode: "run", background: true, failed: true })],
        preset("compact"),
      )[0],
    ).toMatchObject({ placement: "separate", group: "events" })
  })

  test("todo updates never leave an empty row, even on failure", () => {
    const todo = labTool("todo", "todowrite", "error", { todos: [] })
    for (const preset of timelinePresets) expect(placeContent(todo, preset.value).placement).toBe("hidden")
  })

  test("a call stopped before it was written hides", () => {
    const stopped = call({ status: "error", stopped: true, called: false })

    expect(place([stopped], preset("everything"))[0]!.placement).toBe("hidden")
    expect(place([{ ...stopped, called: true }], preset("everything"))[0]!.placement).toBe("separate")
  })

  test("background work stands alone unless its setting groups it", () => {
    const shell = call({ name: "shell", tool: "shell", mode: "run", background: true })

    expect(place([shell], preset("everything"))[0]!.group).toBe("events")
    expect(place([shell], preset("compact"))[0]!.group).toBe("context")
    expect(place([{ ...shell, failed: true }], preset("compact"))[0]!.group).toBe("events")
  })

  test("the placer places each call once", () => {
    const tool = labTool("r", "read", "completed", { path: "/a.ts" })
    let reads = 0
    const placeOf = placer(preset("detailed"), (part) => (reads++, placeFactOf(part)))

    expect(placeOf(tool)).toBe(placeOf(tool))
    expect(reads).toBe(1)
    expect(placeOf(tool)).toEqual(placeContent(tool, preset("detailed")))
  })
})

describe("placeNotice", () => {
  const switched: SessionMessageInfo = { id: "m", type: "agent-switched", agent: "plan", time: { created: 0 } }

  test("what changed the session stands alone even when notices are hidden", () => {
    const detail = custom({ notices: { placement: "hidden" } })

    expect(placeNotice(switched, detail)).toBe("separate")
  })
})

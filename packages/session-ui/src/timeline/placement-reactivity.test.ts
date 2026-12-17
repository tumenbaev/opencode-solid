import { describe, expect, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client/promise"
import { createRoot, createSignal } from "solid-js"
import { isServer } from "solid-js/web"
import { labTool } from "../lab/current-session-scenarios"
import { timelinePresets } from "./detail"
import { projectionRuns } from "./placement-reactivity"
import { createTimelineProjection } from "./projection"
import { timelineGaps } from "./spacing"
import { scriptOutputLayout } from "./script-output"

const detail = timelinePresets.find((item) => item.id === "detailed")!.value

// Solid's server build does not track, so this runs with `bun test --conditions=browser`.
describe.skipIf(isServer)("Timeline placement reactivity", () => {
  test("does not rebuild its rows while calls stream or report progress", () => {
    const runs = (scriptDiffs: boolean, flattenCodeMode = false) =>
      projectionRuns(
        (messages, status) =>
          createTimelineProjection({
            sessionMessages: messages,
            status,
            timelineDetail: () => detail,
            scriptDiffs: () => scriptDiffs,
            flattenCodeMode: () => flattenCodeMode,
          }).rows,
      )

    // Without `full_codemode`, the running script transitions once from 0 calls (Script) to its first flattened call,
    // later identical calls collapse via ×N without rebuilding rows, and its changes place nothing.
    expect(runs(false)).toEqual({ streamed: 1, moved: 1, changed: [0, 0], scripted: 1 })
    // With `full_codemode` alone, the script stays one Execute block while it streams, and places each change once.
    expect(runs(true)).toEqual({ streamed: 0, moved: 1, changed: [1, 1], scripted: 1 })
    // With `full_codemode` + `flattenCodeMode`, the script flattens on its first call, collapses ×N without rebuilds,
    // and still places each script file change once as it arrives.
    expect(runs(true, true)).toEqual({ streamed: 1, moved: 1, changed: [1, 1], scripted: 1 })
  })

  // A history page shifts every message's index; the messages already loaded did not change.
  test("reads only the messages of a history page that lands", () => {
    createRoot((dispose) => {
      const reads: Record<string, number> = {}

      const message = (id: string): SessionMessageInfo => {
        const content = [labTool(id, "shell", "running", { command: "make" }, { metadata: { output: "a" } })]

        return {
          id,
          type: "assistant",
          agent: "build",
          model: { id: "model", providerID: "provider" },
          time: { created: 1 },
          get content() {
            reads[id] = (reads[id] ?? 0) + 1

            return content
          },
        }
      }

      const [messages, setMessages] = createSignal([message("later"), message("latest")])
      const projection = createTimelineProjection({
        sessionMessages: messages,
        status: () => ({ type: "idle" }),
        timelineDetail: () => detail,
      })
      expect(projection.rows().length).toBeGreaterThan(0)
      const before = { ...reads }
      setMessages((loaded) => [message("older"), ...loaded])
      expect(projection.messageByID().has("older")).toBe(true)
      timelineGaps(projection.rows(), projection.messageByID(), projection.contentOf)
      scriptOutputLayout(projection.rows(), projection.contentOf, true)
      expect(reads).toEqual({ ...before, older: 1 })
      dispose()
    })
  })
})

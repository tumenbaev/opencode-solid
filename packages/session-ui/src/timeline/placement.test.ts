import { describe, expect, test } from "bun:test"
import { Predicate } from "effect"
import { createRoot } from "solid-js"
import { timelinePresets, type TimelineDetail } from "./detail"
import { openMark, placementDetails, placementMessages } from "./placement-fixtures"
import { TimelineRow } from "./timeline-row"
import { createTimelineProjection, resolveContent } from "./projection"
import { diffOpens, placeContent } from "./place"

// Pins where the timeline puts every part for each setting: rows, groups, what each holds, and, where a row or
// activity group opens each part on its own, whether it starts open (`*`), closed (`-`) or as the row decides.

const messageByID = new Map(placementMessages.map((message) => [message.id, message]))

function describeRows(detail: TimelineDetail, scriptDiffs: boolean, flattenCodeMode = false) {
  return createRoot((dispose) => {
    const projection = createTimelineProjection({
      sessionMessages: () => placementMessages,
      status: () => ({ type: "idle" }),
      timelineDetail: () => detail,
      scriptDiffs: () => scriptDiffs,
      flattenCodeMode: () => flattenCodeMode,
    })

    const rows = projection.rows().map((row) => {
      if (!Predicate.isTagged(row, "AssistantPart")) return TimelineRow.key(row)
      const refs = row.group.type === "part" ? [row.group.ref] : row.group.refs

      return `${TimelineRow.key(row)} [${row.group.type}${row.group.type === "file" && diffOpens(detail) ? " diffs open" : ""}] ${refs
        .map((ref) => {
          const content = resolveContent(messageByID.get(ref.messageID), ref.partID)

          if (row.group.type !== "part" && row.group.type !== "context") return ref.partID
          const open = content ? placeContent(content, detail).opens : undefined

          return ref.partID + openMark(open)
        })
        .join(", ")}`
    })

    dispose()

    return rows
  })
}

// With `full_codemode` each script is one Execute block and its changes show; without it, scripts flatten into calls.
describe.each([
  ["full_codemode off", false],
  ["full_codemode on", true],
] as const)("Timeline placement, %s", (_, scriptDiffs) => {
  test.each(Object.entries(placementDetails))("%s", (_, detail) => {
    expect(describeRows(detail, scriptDiffs)).toMatchSnapshot()
  })

  test.each(["quiet", "text-only"] as const)("keeps failed calls visible in %s", (name) => {
    const rows = describeRows(timelinePresets.find((preset) => preset.id === name)!.value, scriptDiffs)

    for (const id of ["shell_fail", "custom_err", "exec_err", "shell_timeout", "bash_err"]) {
      expect(rows.some((row) => row.includes(`:${id} [`))).toBe(true)
    }
    expect(rows.some((row) => row.includes(":shell_1 ["))).toBe(false)
  })
})

describe("Timeline placement, full_codemode on + flattenCodeMode on", () => {
  test("flattens scripts into native calls while keeping script file diff rows", () => {
    const everything = Object.entries(placementDetails).find(([name]) => name === "everything")![1]
    const rows = describeRows(everything, true, true)

    expect(rows.some((row) => row.includes(":call:"))).toBe(true)
    expect(rows.some((row) => row.includes(":file:"))).toBe(true)
  })
})

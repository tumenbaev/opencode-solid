import type { SelectedLineRange } from "@pierre/diffs"
import { previewSelectedLines } from "../pierre/selection-bridge"
import { text, type ViewDiff } from "./session-diff"

export function isCurrentSelection(range: SelectedLineRange) {
  return range.side !== "deletions" && range.endSide !== "deletions"
}

export function selectionSide(range: SelectedLineRange) {
  return range.endSide ?? range.side ?? "additions"
}

export function selectionPreview(diff: ViewDiff, range: SelectedLineRange) {
  const contents = text(diff, selectionSide(range))

  return contents.length ? previewSelectedLines(contents, range) : undefined
}

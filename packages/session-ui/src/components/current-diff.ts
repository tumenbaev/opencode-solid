import type { FileDiffMetadata, Hunk } from "@pierre/diffs"

/**
 * Give Pierre an additions-only diff against the unchanged lines. Keep the producer's
 * alignment and new-side coordinates: re-diffing could move highlights between
 * identical lines, and hiding DOM rows would leave gaps in the virtual layout.
 */
export function currentDiff(diff: FileDiffMetadata): FileDiffMetadata {
  if (!diff.hunks.some((hunk) => hunk.deletionLines > 0)) return diff

  const hunks: Hunk[] = []
  const context: string[] = []
  let added = 0
  let end = 0

  // Full files include collapsed context in the line arrays; partial patches do not.
  const copyContext = (until: number) => {
    for (let i = context.length + added; i < until; i++) context.push(diff.additionLines[i]!)
  }

  for (const hunk of diff.hunks) {
    if (hunk.additionCount === 0) continue

    const start = hunk.additionStart - 1
    const deletionCount = hunk.additionCount - hunk.additionLines
    const deletionLineIndex = hunk.additionLineIndex - added
    // In a patch header a zero-length range names the preceding line.
    const deletionStart = start - added + (deletionCount === 0 ? 0 : 1)
    const hunkContent: Hunk["hunkContent"] = []
    for (const block of hunk.hunkContent) {
      const index = block.additionLineIndex - added
      if (block.type === "context") {
        hunkContent.push({ ...block, deletionLineIndex: index })
      } else if (block.additions > 0) {
        copyContext(block.additionLineIndex)
        hunkContent.push({ ...block, deletionLineIndex: index, deletions: 0 })
        added += block.additions
      }
    }

    hunks.push({
      ...hunk,
      hunkContent,
      hunkSpecs: undefined,
      collapsedBefore: start - end,
      deletionStart,
      deletionLineIndex,
      deletionCount,
      deletionLines: 0,
      noEOFCRDeletions: hunk.noEOFCRAdditions && hunkContent.at(-1)?.type === "context",
      unifiedLineStart: start,
      splitLineStart: start,
      unifiedLineCount: hunk.additionCount,
      splitLineCount: hunk.additionCount,
    })
    end = start + hunk.additionCount
  }

  copyContext(diff.additionLines.length)
  const count = diff.isPartial ? end : diff.additionLines.length
  return {
    ...diff,
    hunks,
    deletionLines: context,
    deletionCharacterCount: context.reduce((sum, line) => sum + line.length, 0),
    unifiedLineCount: count,
    splitLineCount: count,
    // Pierre deduplicates worker requests and identifies rendered targets by this key.
    cacheKey: diff.cacheKey === undefined ? undefined : `current:${diff.cacheKey}`,
  }
}

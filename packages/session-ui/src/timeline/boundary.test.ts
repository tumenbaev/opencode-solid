import { describe, expect, test } from "bun:test"
import path from "node:path"

const folder = import.meta.dir

const root = "[data-timeline]"

describe("Timeline styles", () => {
  test("every style in the folder is scoped to the timeline", async () => {
    const files = await Array.fromAsync(new Bun.Glob("**/*.css").scan({ cwd: folder, absolute: true }))

    const unscoped = await Promise.all(
      files.map(async (file) =>
        topLevelSelectors(await Bun.file(file).text())
          .filter((selector) => !scoped(selector))
          .map((selector) => `${path.relative(folder, file)}: ${selector}`),
      ),
    )

    expect(unscoped.flat()).toEqual([])
  })
})

// At-rules name things globally, so they carry the folder's prefix; everything else hangs off the root.
function scoped(selector: string) {
  if (selector.startsWith("@keyframes ")) return selector.startsWith("@keyframes timeline-")

  if (selector.startsWith("@property ")) return selector.startsWith("@property --timeline-")

  return (
    selector === root ||
    selector.startsWith(`${root} `) ||
    selector.startsWith(`${root}[`) ||
    selector.startsWith(`${root}:`)
  )
}

// The selectors of each top-level rule, split at commas outside parentheses.
function topLevelSelectors(css: string) {
  const selectors: string[] = []
  let depth = 0
  let buffer = ""

  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (char === "{" && depth === 0) selectors.push(...splitSelectors(buffer))

    if (char === "{" || char === "}" || (char === ";" && depth === 0)) buffer = ""
    else buffer += char

    if (char === "{") depth++

    if (char === "}") depth--
  }

  return selectors
}

function splitSelectors(text: string) {
  const parts = [""]
  let parens = 0

  for (const char of text) {
    if (char === "," && parens === 0) {
      parts.push("")
      continue
    }

    if (char === "(") parens++

    if (char === ")") parens--
    parts[parts.length - 1] += char
  }

  return parts.flatMap((part) => {
    const value = part.trim().replace(/\s+/g, " ")

    return value ? [value] : []
  })
}

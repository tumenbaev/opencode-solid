import { describe, expect, test } from "bun:test"
import { findTerminalLink, type LinkSource } from "./link-search"
import { terminalUrlTarget } from "./terminal-key-event"

type Row = { text: string; wrapped?: boolean; hidden?: number; uri?: { from: number; to: number; href: string } }

function screen(width: number, rows: Row[], history = 0): LinkSource {
  return {
    history,
    line: (y) => {
      const row = rows[y]

      if (!row) return

      return {
        length: width,
        // As in ghostty-web, a scrollback row never says that it wrapped.
        isWrapped: y >= history && !!row.wrapped,
        getCell: (x) => ({
          getCodepoint: () => row.text.codePointAt(x) ?? 0,
          getHyperlinkId: () => (row.uri && x >= row.uri.from && x < row.uri.to ? 1 : 0),
          isInvisible: () => (x === row.hidden ? 1 : 0),
        }),
      }
    },
    uri: (_x, y) => rows[y]?.uri?.href ?? null,
  }
}

describe("findTerminalLink", () => {
  test("finds a URL under the cell only, without the punctuation after it", () => {
    const source = screen(40, [{ text: "see https://a.test/x?y=1, or not" }])
    const link = { href: "https://a.test/x?y=1", label: "https://a.test/x?y=1", guessed: false }

    expect(findTerminalLink(source, 4, 0)).toEqual(link)
    expect(findTerminalLink(source, 23, 0)).toEqual(link)
    expect(findTerminalLink(source, 3, 0)).toBeUndefined()
    expect(findTerminalLink(source, 24, 0)).toBeUndefined()
    expect(findTerminalLink(source, 35, 0)).toBeUndefined()
  })

  test("joins a wrapped URL from any of its rows, and stops at a real line break", () => {
    const source = screen(10, [
      { text: "https://a." },
      { text: "test/12345", wrapped: true },
      { text: "678", wrapped: true },
      { text: "next" },
    ])
    const link = { href: "https://a.test/12345678", label: "https://a.test/12345678", guessed: false }

    for (const row of [0, 1, 2]) expect(findTerminalLink(source, 1, row)).toEqual(link)
    expect(findTerminalLink(source, 1, 3)).toBeUndefined()

    const broken = screen(10, [{ text: "https://a." }, { text: "test" }])
    expect(findTerminalLink(broken, 1, 0)?.href).toBe("https://a")
  })

  test("marks a URL joined across scrollback rows as a guess, but not one that fits its row there", () => {
    const rows = [{ text: "https://ab" }, { text: "c.test/123" }, { text: "45", wrapped: true }]

    expect(findTerminalLink(screen(10, rows, 2), 0, 2)).toMatchObject({
      href: "https://abc.test/12345",
      guessed: true,
    })
    // Only the row at the top of the screen continues the URL, and that one is known.
    expect(findTerminalLink(screen(10, rows.slice(0, 1).concat({ text: "c.test", wrapped: true }), 1), 0, 0)).toEqual({
      href: "https://abc.test",
      label: "https://abc.test",
      guessed: false,
    })
    expect(findTerminalLink(screen(20, [{ text: "https://a.test" }, { text: "x" }], 2), 0, 0)?.guessed).toBe(false)
  })

  test("reports what a wrapped explicit hyperlink shows, also when that is another URL", () => {
    const href = "https://real.test/"
    const source = screen(10, [
      { text: "go https:/", uri: { from: 3, to: 10, href } },
      { text: "/fake.test", wrapped: true, uri: { from: 0, to: 10, href } },
    ])

    for (const row of [0, 1])
      expect(findTerminalLink(source, 5, row)).toEqual({ href, label: "https://fake.test", guessed: false })
  })

  test("a link with hidden characters has no label", () => {
    const plain = screen(20, [{ text: "https://a.test/axb", hidden: 16 }])
    expect(findTerminalLink(plain, 0, 0)).toEqual({ href: "https://a.test/axb", label: undefined, guessed: false })

    // The hidden cell looks like the space in the address.
    const uri = { from: 0, to: 18, href: "https://a.test/a b" }
    const explicit = screen(20, [{ text: "https://a.test/axb", hidden: 16, uri }])
    expect(findTerminalLink(explicit, 0, 0)).toEqual({ href: uri.href, label: undefined, guessed: false })
  })

  test("finds the longest URL whole in a narrow terminal, and never cuts a longer one to a length that opens", () => {
    const wrap = (url: string) =>
      screen(
        10,
        Array.from({ length: Math.ceil(url.length / 10) }, (_, row) => ({
          text: url.slice(row * 10, (row + 1) * 10),
          wrapped: row > 0,
        })),
      )
    const longest = "https://a.test/".padEnd(4096, "a")

    for (const row of [0, 409]) expect(findTerminalLink(wrap(longest), 0, row)?.href).toBe(longest)

    // The search ends among the dots of the second one, which are no trailing punctuation.
    for (const rest of ["a".repeat(100), ".".repeat(110) + "end"])
      expect(terminalUrlTarget(findTerminalLink(wrap(longest + rest), 0, 0)!.href)).toBe("blocked")
  })
})

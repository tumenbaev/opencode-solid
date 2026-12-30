import { MAX_URL_LENGTH } from "./terminal-key-event"

export type TerminalLink = {
  readonly href: string
  /** What the terminal shows for the link; an explicit hyperlink can show any text. Undefined if it hides a part. */
  readonly label: string | undefined
  /** The URL was joined across rows that only look wrapped, so it may be wrong. */
  readonly guessed: boolean
}

// The URLs ghostty-web underlines, limited to the schemes the app opens.
const URL_PATTERN = /(?:https?:\/\/|mailto:)[\w\-.~:/?#@!$&*+,;=%]+/gi

const TRAILING_PUNCTUATION = /[.,;!?]+$/

type Line = {
  readonly length: number
  /** Whether the row continues the one above. */
  readonly isWrapped: boolean
  getCell(x: number): { getCodepoint(): number; getHyperlinkId(): number; isInvisible(): number } | undefined
}

export type LinkSource = {
  /** Rows of scrollback above the screen, for which ghostty-web does not know whether they wrapped. */
  readonly history: number
  line(y: number): Line | undefined
  uri(x: number, y: number): string | null
}

/** The link that covers a cell. A URL that wraps is one link from any of its rows. */
export function findTerminalLink(source: LinkSource, col: number, row: number): TerminalLink | undefined {
  const line = source.line(row)

  if (!line || col >= line.length) return

  const width = line.length
  // Rows joined each way: enough for the longest URL the app opens, so a longer one is refused and not cut short.
  const reach = Math.ceil(MAX_URL_LENGTH / width) + 1
  const lines = [line]
  let start = row

  while (row - start < reach) {
    const above = source.line(start - 1)

    if (!above || !continues(source, above, lines[0]!, start)) break
    lines.unshift(above)
    start--
  }

  for (let y = row + 1; y - row <= reach; y++) {
    const below = source.line(y)

    if (!below || !continues(source, lines[lines.length - 1]!, below, y)) break
    lines.push(below)
  }

  // One UTF-16 unit for each cell, so an offset in the text is a cell.
  const text = lines.map((item) => Array.from({ length: width }, (_, x) => glyph(item, x)).join("")).join("")
  const at = (row - start) * width + col
  const cell = (offset: number) => lines[Math.floor(offset / width)]?.getCell(offset % width)

  const uri = (offset: number) =>
    cell(offset)?.getHyperlinkId() ? source.uri(offset % width, start + Math.floor(offset / width)) : null

  const label = (from: number, to: number) => {
    for (let offset = from; offset < to; offset++) if (cell(offset)?.isInvisible()) return

    return text.slice(from, to)
  }

  const href = uri(at)

  if (href) {
    let from = at
    let to = at + 1

    while (from > 0 && uri(from - 1) === href) from--

    while (to < text.length && uri(to) === href) to++

    return { href, label: label(from, to), guessed: false }
  }

  for (const match of text.matchAll(URL_PATTERN)) {
    // A match over the limit may end where the search did, so trimming it could make a cut URL short enough to open.
    const url = match[0].length > MAX_URL_LENGTH ? match[0] : match[0].replace(TRAILING_PUNCTUATION, "")
    const from = match.index
    const to = from + url.length

    if (at < from || at >= to) continue

    // Every row the URL enters after its first, while that row is in scrollback.
    const second = start + Math.floor(from / width) + 1
    const last = start + Math.floor((to - 1) / width)

    return { href: url, label: label(from, to), guessed: second <= last && second < source.history }
  }
}

function continues(source: LinkSource, above: Line, line: Line, y: number) {
  if (y >= source.history) return line.isWrapped

  // Text that runs through the edge of the row above probably wrapped there.
  return glyph(above, above.length - 1) !== " " && glyph(line, 0) !== " "
}

function glyph(line: Line, x: number) {
  const code = line.getCell(x)?.getCodepoint() ?? 0

  if (code <= 32) return " "

  return code > 0xffff ? "\ufffd" : String.fromCharCode(code)
}

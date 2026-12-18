type UserMessageBlock = { type: "text"; text: string; start: number } | { type: "quote"; text: string }

// Only explicit quote lines count; the first unprefixed line is the user's own text.
// Leave ordinary messages on the normal text renderer, without splitting them into lines.
export function userMessageBlocks(text: string): UserMessageBlock[] | undefined {
  if (!text.startsWith(">") && !text.includes("\n>")) return
  const lines = text.split("\n")
  const blocks: UserMessageBlock[] = []
  let start = 0
  let normalStart = 0
  let quote: string[] | undefined
  let fence: { char: string; length: number } | undefined

  for (const line of lines) {
    const content = line.endsWith("\r") ? line.slice(0, -1) : line
    const marker = content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    const quoted = !fence && (content === ">" || content.startsWith("> "))

    if (quoted) {
      if (!quote) {
        // The newline immediately before a block is represented by the block boundary.
        if (start > normalStart) {
          let end = start - 1
          if (text[end - 1] === "\r") end--
          blocks.push({ type: "text", text: text.slice(normalStart, end), start: normalStart })
        }
        quote = []
      }
      quote.push(content === ">" ? "" : content.slice(2))
    } else {
      if (quote) {
        blocks.push({ type: "quote", text: quote.join("\n") })
        quote = undefined
        normalStart = start
      }
      if (marker) {
        const token = marker[1]
        if (!fence) fence = { char: token[0], length: token.length }
        else if (token[0] === fence.char && token.length >= fence.length && !marker[2].trim()) fence = undefined
      }
    }
    start += line.length + 1
  }

  if (!quote && !blocks.length) return
  if (quote) blocks.push({ type: "quote", text: quote.join("\n") })
  else if (normalStart < text.length) blocks.push({ type: "text", text: text.slice(normalStart), start: normalStart })
  return blocks
}

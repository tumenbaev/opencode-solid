import { describe, expect, test } from "bun:test"
import { userMessageBlocks } from "./user-message-blocks"

describe("userMessageBlocks", () => {
  test("alternates quotes and normal text without blank separators", () => {
    const text = "before\n> first\n>\n> third\nafter @file\n> second\nend"
    expect(userMessageBlocks(text)).toEqual([
      { type: "text", text: "before", start: 0 },
      { type: "quote", text: "first\n\nthird" },
      { type: "text", text: "after @file", start: text.indexOf("after") },
      { type: "quote", text: "second" },
      { type: "text", text: "end", start: text.lastIndexOf("end") },
    ])
  })

  test("preserves whitespace and offsets around quoted blocks", () => {
    const text = "  before\n\n>  indented\n> \n>\n\n  after\n"
    expect(userMessageBlocks(text)).toEqual([
      { type: "text", text: "  before\n", start: 0 },
      { type: "quote", text: " indented\n\n" },
      { type: "text", text: "\n  after\n", start: text.indexOf("\n\n  after") + 1 },
    ])
    expect(userMessageBlocks(">")).toEqual([{ type: "quote", text: "" }])
  })

  test("leaves ordinary text and fenced code alone", () => {
    const text = "comparison > value\n>not a quote\n```ts\n> code\n```\n~~~\n> more code\n~~~"
    expect(userMessageBlocks(text)).toBeUndefined()
    expect(userMessageBlocks(`${text}\n> quote`)).toEqual([
      { type: "text", text, start: 0 },
      { type: "quote", text: "quote" },
    ])
  })

  test("handles CRLF at block boundaries", () => {
    const text = "before\r\n> quote\r\nafter"
    expect(userMessageBlocks(text)).toEqual([
      { type: "text", text: "before", start: 0 },
      { type: "quote", text: "quote" },
      { type: "text", text: "after", start: text.indexOf("after") },
    ])
  })
})

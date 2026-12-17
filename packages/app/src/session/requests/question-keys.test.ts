import { describe, expect, test } from "bun:test"
import { questionEnter } from "./question-keys"

describe("questionEnter", () => {
  const enter = {
    key: "Enter",
    keyCode: 13,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
  }

  test("Shift selects unless Cmd or Ctrl forces submission", () => {
    const shift = { ...enter, shiftKey: true }
    expect(questionEnter(shift)).toBe("select")
    expect(questionEnter({ ...shift, metaKey: true })).toBe("submit")
    expect(questionEnter({ ...shift, ctrlKey: true })).toBe("submit")
  })

  test("ignores Alt+Enter, other keys and IME confirmations", () => {
    expect(questionEnter({ ...enter, altKey: true })).toBeUndefined()
    expect(questionEnter({ ...enter, key: " " })).toBeUndefined()
    expect(questionEnter({ ...enter, isComposing: true })).toBeUndefined()
    expect(questionEnter({ ...enter, keyCode: 229 })).toBeUndefined()
  })
})

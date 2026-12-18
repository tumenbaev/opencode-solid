import { expect, test } from "bun:test"
import { readReadingPosition, writeReadingPosition } from "./reading-position"

test("retrying a failed save keeps reading positions written by another window", () => {
  const key = "opencode.timeline.reading-position.v1"
  const local = { key: "user-message:msg_a", messageID: "msg_a", offset: 12 }
  const other = { key: "user-message:msg_b", messageID: "msg_b", offset: 21 }
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("Storage denied", "SecurityError")
    },
  })

  try {
    writeReadingPosition("local", local)
    expect(readReadingPosition("local")).toEqual(local)
  } finally {
    Object.defineProperty(globalThis, "localStorage", original)
  }

  try {
    localStorage.setItem(key, JSON.stringify([{ sessionKey: "other", ...other }]))
    writeReadingPosition("third", { ...local, offset: 30 })
    expect(readReadingPosition("other")).toEqual(other)
    expect(JSON.parse(localStorage.getItem(key)!)).toContainEqual({ sessionKey: "local", ...local })
  } finally {
    localStorage.removeItem(key)
  }
})

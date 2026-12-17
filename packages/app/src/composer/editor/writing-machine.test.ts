import { expect, test } from "bun:test"
import { IDLE_WRITING, isWriting, transitionWriting } from "./writing-machine"

test("only a keyboard seen during this stretch of writing can dismiss it", () => {
  const writing = transitionWriting(IDLE_WRITING, "start")
  expect(transitionWriting(writing, "keyboard.hidden")).toBe(writing)
  const typing = transitionWriting(writing, "keyboard.shown")
  expect(transitionWriting(typing, "start")).toBe(typing)
  expect(transitionWriting(typing, "keyboard.hidden")).toBe(IDLE_WRITING)

  const interrupted = transitionWriting(typing, "interrupt")
  expect(isWriting(transitionWriting(interrupted, "keyboard.hidden"))).toBe(true)
  expect(transitionWriting(interrupted, "end")).toBe(IDLE_WRITING)
  expect(transitionWriting(IDLE_WRITING, "keyboard.shown")).toBe(IDLE_WRITING)
})

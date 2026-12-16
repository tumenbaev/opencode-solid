import { expect, test } from "bun:test"
import { IDLE_TAP, transitionReadingTap } from "./reading-tap-machine"

test("both reading shortcuts reach 160px above the safe area", () => {
  const tap = (x: number, y: number) => {
    const press = { type: "press", x, y, time: 0, bottom: 800, middle: 195, reading: true } as const
    const { state } = transitionReadingTap(IDLE_TAP, press)
    return transitionReadingTap(state, { type: "click", x, y, time: 100 }).action
  }
  expect(tap(100, 640)).toBe("tabs")
  expect(tap(290, 640)).toBe("compose")
  expect(tap(290, 639)).toBeUndefined()
})

test("a drag, long press or cancelled touch can't activate a reading shortcut", () => {
  const press = { type: "press", x: 230, y: 700, time: 10, bottom: 800, middle: 195, reading: true } as const
  const click = { type: "click", x: 230, y: 700, time: 100 } as const
  const { state } = transitionReadingTap(IDLE_TAP, press)
  expect(transitionReadingTap(state, { ...click, time: 600 }).action).toBeUndefined()
  expect(transitionReadingTap(state, { ...click, y: 672 }).action).toBeUndefined()
  const cancelled = transitionReadingTap(state, { type: "cancel" })
  expect(transitionReadingTap(cancelled.state, click).action).toBeUndefined()
  const writing = transitionReadingTap(IDLE_TAP, { ...press, reading: false })
  expect(transitionReadingTap(writing.state, click).action).toBe("dismiss")
})

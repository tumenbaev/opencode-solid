import { expect, test } from "bun:test"
import { INITIAL_MOBILE_STOP_STATE, transitionMobileStop } from "./mobile-stop-machine"

test("claims Stop on the first press and only releases the matching attempt", () => {
  const first = transitionMobileStop(INITIAL_MOBILE_STOP_STATE, { type: "pressed" })
  expect(first).toEqual({ type: "pending", attempt: 1 })
  expect(transitionMobileStop(first, { type: "pressed" })).toBe(first)

  const retry = transitionMobileStop(first, { type: "released", attempt: 1 })
  expect(retry.type).toBe("idle")
  const second = transitionMobileStop(retry, { type: "pressed" })
  expect(second).toEqual({ type: "pending", attempt: 2 })
  expect(transitionMobileStop(second, { type: "released", attempt: 1 })).toBe(second)
})

test("ignores a late Stop completion after the control unmounts", () => {
  const pending = transitionMobileStop(INITIAL_MOBILE_STOP_STATE, { type: "pressed" })
  const disposed = transitionMobileStop(pending, { type: "disposed" })
  expect(disposed.type).toBe("disposed")
  expect(transitionMobileStop(disposed, { type: "released", attempt: 1 })).toBe(disposed)
})

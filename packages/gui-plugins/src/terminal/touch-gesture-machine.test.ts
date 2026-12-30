import { describe, expect, test } from "bun:test"
import {
  GESTURE_IDLE,
  transitionGesture,
  type GestureAction,
  type GestureEvent,
  type GestureState,
} from "./touch-gesture-machine"

const link = { href: "https://a.test", label: "https://a.test", guessed: false }
const press = { type: "press", press: { x: 100, y: 100, time: 0, link, bottom: true } } as const
const release = { type: "release", time: 100 } as const
const move = (y: number, time = 50, x = 100) => ({ type: "move", x, y, time, step: 20 }) as const

function replay(...events: GestureEvent[]) {
  const actions: GestureAction[] = []
  let state: GestureState = GESTURE_IDLE

  for (const event of events) {
    const next: ReturnType<typeof transitionGesture> = transitionGesture(state, event)
    state = next.state

    if (next.action) actions.push(next.action)
  }

  return { state, actions }
}

describe("transitionGesture", () => {
  test("a short press that stays in place is a tap where it began", () => {
    expect(replay(press, move(105), release).actions).toEqual([{ type: "tap", press: press.press }])
  })

  test("a hold, a sideways swipe, a cancelled press and a drag too short to scroll are not taps", () => {
    expect(replay(press, { type: "release", time: 500 }).actions).toEqual([])
    expect(replay(press, move(105, 50, 130), release).actions).toEqual([])
    expect(replay(press, { type: "cancel" }, release).actions).toEqual([])
    expect(replay(press, move(112), release).actions).toEqual([])
    // The Paste menu is open by now, so the finger no longer scrolls.
    expect(replay(press, move(200, 600)).state).toBe(GESTURE_IDLE)
  })

  test("a drag scrolls by whole steps from the edge of the tap area and keeps what is left over", () => {
    // One move is enough, for a flick the browser reports as a single one.
    expect(replay(press, move(150), release).actions).toEqual([{ type: "scroll", steps: 2 }])
    expect(replay(press, move(50), release).actions).toEqual([{ type: "scroll", steps: -2 }])

    // Steps end at 128, 148 and 168; turning back needs a whole step from the last of them.
    const result = replay(press, move(110), move(130), move(170), move(150), move(147, 700), release)
    expect(result.actions).toEqual([
      { type: "scroll", steps: 1 },
      { type: "scroll", steps: 2 },
      { type: "scroll", steps: -1 },
    ])
    expect(result.state).toBe(GESTURE_IDLE)
  })
})

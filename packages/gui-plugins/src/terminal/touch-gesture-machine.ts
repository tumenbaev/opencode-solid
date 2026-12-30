import type { TerminalLink } from "./link-search"

export type Press = {
  readonly x: number
  readonly y: number
  readonly time: number
  /** The link under the finger. */
  readonly link: TerminalLink | undefined
  /** Whether the press is in the area that opens the keyboard. */
  readonly bottom: boolean
}

/** One finger on the terminal: a tap, or a vertical drag that scrolls. */
export type GestureState =
  | { readonly type: "idle" }
  | { readonly type: "pressed"; readonly press: Press }
  /** `y` is where the finger was at the last whole step. */
  | { readonly type: "scrolling"; readonly y: number }

export type GestureEvent =
  | { readonly type: "press"; readonly press: Press }
  /** `step` is the distance the finger moves for each step of scrolling. */
  | { readonly type: "move"; readonly x: number; readonly y: number; readonly time: number; readonly step: number }
  | { readonly type: "release"; readonly time: number }
  | { readonly type: "cancel" }

export type GestureAction =
  | { readonly type: "tap"; readonly press: Press }
  /** The finger moved by this many steps, down when positive. */
  | { readonly type: "scroll"; readonly steps: number }

export const GESTURE_IDLE: { readonly type: "idle" } = { type: "idle" }

/** The Paste menu opens after this long, so the press is no longer a tap or a drag. */
export const LONG_PRESS_MS = 500

/** How far a finger may move and still hold or tap. */
export const TOUCH_SLOP = 8

export function transitionGesture(
  state: GestureState,
  event: GestureEvent,
): { readonly state: GestureState; readonly action?: GestureAction } {
  if (event.type === "press") return { state: { type: "pressed", press: event.press } }

  if (state.type === "idle") return { state }

  if (event.type === "cancel") return { state: GESTURE_IDLE }

  if (event.type === "release") {
    if (state.type !== "pressed" || event.time - state.press.time >= LONG_PRESS_MS) return { state: GESTURE_IDLE }

    return { state: GESTURE_IDLE, action: { type: "tap", press: state.press } }
  }

  if (state.type === "pressed") {
    const { press } = state
    const x = event.x - press.x
    const y = event.y - press.y

    if (Math.hypot(x, y) <= TOUCH_SLOP) return { state }

    if (Math.abs(x) > Math.abs(y) || event.time - press.time >= LONG_PRESS_MS) return { state: GESTURE_IDLE }

    // Scrolling starts where the finger left the tap area, so the text does not jump by the slop.
    return scroll(press.y + Math.sign(y) * Math.min(Math.abs(y), TOUCH_SLOP), event)
  }

  return scroll(state.y, event)
}

function scroll(from: number, event: { readonly y: number; readonly step: number }) {
  const steps = Math.trunc((event.y - from) / event.step)
  const state = { type: "scrolling", y: from + steps * event.step } as const

  return steps ? { state, action: { type: "scroll", steps } as const } : { state }
}

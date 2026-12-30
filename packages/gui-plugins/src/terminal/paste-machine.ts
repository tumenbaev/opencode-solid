import { TOUCH_SLOP } from "./touch-gesture-machine"

type Point = { x: number; y: number }

export type PasteState =
  | { type: "idle" }
  | { type: "pressing"; point: Point; attempt: symbol }
  | { type: "menu"; point: Point }
  | { type: "reading"; attempt: symbol }

export type PasteEvent =
  | { type: "down"; point: Point; attempt: symbol }
  | { type: "held" | "paste" | "read"; attempt: symbol }
  | { type: "release" | "dismiss" }

export function transitionPaste(state: PasteState, event: PasteEvent): PasteState {
  if (event.type === "dismiss") return state.type === "idle" ? state : { type: "idle" }

  if (event.type === "down") return { type: "pressing", point: event.point, attempt: event.attempt }

  if (state.type === "pressing") {
    if (event.type === "release") return { type: "idle" }
    if (event.type === "held" && state.attempt === event.attempt) return { type: "menu", point: state.point }
  }

  if (state.type === "menu" && event.type === "paste") return { type: "reading", attempt: event.attempt }

  if (state.type === "reading" && event.type === "read" && state.attempt === event.attempt) return { type: "idle" }

  return state
}

export const pasteMenu = (state: PasteState) => (state.type === "menu" ? state.point : undefined)

export const pastePress = (state: PasteState) => (state.type === "pressing" ? state : undefined)

export function pasteMoved(state: PasteState, x: number, y: number) {
  const point = pastePress(state)?.point

  return !!point && Math.hypot(x - point.x, y - point.y) > TOUCH_SLOP
}

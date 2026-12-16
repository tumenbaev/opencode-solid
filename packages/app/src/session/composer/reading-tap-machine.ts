export type ReadingTap =
  | { type: "idle" }
  | { type: "pressed"; x: number; y: number; time: number; action: "dismiss" | "tabs" | "compose" }

export type ReadingTapEvent =
  | { type: "press"; x: number; y: number; time: number; reading: boolean; middle: number; bottom: number }
  | { type: "click"; x: number; y: number; time: number }
  | { type: "cancel" }

export const IDLE_TAP: ReadingTap = { type: "idle" }

// Capture intent before the browser blurs the editor. A tap to dismiss must not reopen it on click.
export function transitionReadingTap(state: ReadingTap, event: ReadingTapEvent) {
  if (event.type === "press") {
    const { x, y, time, bottom } = event
    if (event.reading && y < bottom - 160) return { state: IDLE_TAP }
    const action = !event.reading ? "dismiss" : x < event.middle ? "tabs" : "compose"

    return { state: { type: "pressed", x, y, time, action } satisfies ReadingTap }
  }

  if (
    event.type === "click" &&
    state.type === "pressed" &&
    event.time - state.time < 500 &&
    Math.hypot(event.x - state.x, event.y - state.y) < 10
  )
    return { state: IDLE_TAP, action: state.action }

  return { state: IDLE_TAP }
}

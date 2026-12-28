/** Each `height` is the app's height above the keyboard, in layout pixels. */
export type KeyboardState =
  | { readonly type: "closed" }
  /** Laid out for a keyboard that was asked for and has not been measured yet. */
  | { readonly type: "reserved"; readonly height: number }
  | { readonly type: "open"; readonly height: number }

/** A measured `height` is undefined while no keyboard covers the page. */
export type KeyboardViewportEvent =
  | { readonly type: "reserve"; readonly height: number }
  | { readonly type: "focused" | "measured" | "timed-out"; readonly height: number | undefined }
  | { readonly type: "released" }

export const KEYBOARD_CLOSED: KeyboardState = Object.freeze({ type: "closed" })

const same = (a: number, b: number) => Math.abs(a - b) < 1

export function transitionKeyboard(state: KeyboardState, event: KeyboardViewportEvent): KeyboardState {
  if (event.type === "released") return state.type === "closed" ? state : KEYBOARD_CLOSED

  if (event.type === "reserve") return state.type === "closed" ? { type: "reserved", height: event.height } : state

  // Focus moved to a writing field while the keyboard was already up.
  if (event.type === "focused")
    return state.type === "closed" && event.height ? { type: "open", height: event.height } : state

  if (event.type === "timed-out") {
    if (state.type !== "reserved") return state

    return event.height ? { type: "open", height: event.height } : KEYBOARD_CLOSED
  }

  // While a keyboard opens, iOS can still report the previous one leaving, or a partial height. Following those would
  // move the layout twice, so a reservation holds until it times out.
  if (state.type !== "open") return state

  if (!event.height) return KEYBOARD_CLOSED

  return same(event.height, state.height) ? state : { type: "open", height: event.height }
}

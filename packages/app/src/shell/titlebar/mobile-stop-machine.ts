type MobileStopState =
  | { readonly type: "idle"; readonly attempt: number }
  | { readonly type: "pending"; readonly attempt: number }
  | { readonly type: "disposed" }

export type MobileStopEvent =
  | { readonly type: "pressed" }
  | { readonly type: "released"; readonly attempt: number }
  | { readonly type: "disposed" }

export const INITIAL_MOBILE_STOP_STATE: MobileStopState = { type: "idle", attempt: 0 }

export const selectMobileStopPending = (state: MobileStopState) => state.type === "pending"

export function transitionMobileStop(state: MobileStopState, event: MobileStopEvent): MobileStopState {
  if (state.type === "disposed") return state

  switch (event.type) {
    case "pressed":
      return state.type === "idle" ? { type: "pending", attempt: state.attempt + 1 } : state
    case "released":
      return state.type === "pending" && state.attempt === event.attempt
        ? { type: "idle", attempt: state.attempt }
        : state
    case "disposed":
      return { type: "disposed" }
  }
}

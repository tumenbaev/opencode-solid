export type WritingState = { type: "idle" } | { type: "writing"; keyboard: "unknown" | "visible" }
export type WritingEvent = "start" | "end" | "interrupt" | "keyboard.shown" | "keyboard.hidden"

export const IDLE_WRITING: WritingState = Object.freeze({ type: "idle" })
const WRITING: WritingState = Object.freeze({ type: "writing", keyboard: "unknown" })
const TYPING: WritingState = Object.freeze({ type: "writing", keyboard: "visible" })

export function isWriting(state: WritingState) {
  return state.type === "writing"
}

// A picker borrows focus. Its keyboard closing (including the search field's) isn't a dismissal
// of the draft. Wait for the editor's own keyboard to be seen again before accepting a close.
export function transitionWriting(state: WritingState, event: WritingEvent): WritingState {
  if (state.type === "idle") return event === "start" ? WRITING : state
  switch (event) {
    case "start":
      return state
    case "end":
      return IDLE_WRITING
    case "interrupt":
      return WRITING
    case "keyboard.shown":
      return TYPING
    case "keyboard.hidden":
      return state.keyboard === "visible" ? IDLE_WRITING : state
  }
}

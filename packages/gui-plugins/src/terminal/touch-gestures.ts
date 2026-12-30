import { makeEventListener } from "@solid-primitives/event-listener"
import type { Terminal } from "ghostty-web"
import { onCleanup } from "solid-js"
import { findTerminalLink, type TerminalLink } from "./link-search"
import { GESTURE_IDLE, transitionGesture, type GestureEvent, type GestureState, type Press } from "./touch-gesture-machine"

/** The area at the bottom of the terminal that opens the keyboard, as tall as the timeline's in immersive reading. */
const KEYBOARD_AREA = 160

/** ghostty-web turns this much wheel into one arrow key, and any amount into one mouse wheel report. */
const WHEEL_TICK = 33

/** Rows a full-screen app usually scrolls for one mouse wheel report. */
const REPORT_ROWS = 3

/**
 * Touch on a phone: reports taps, and scrolls with a drag. Replaces ghostty-web's own handling, which opens the keyboard
 * on every touch. Returns a function that ends the current gesture without a tap. Call it under an owner.
 */
export function bindTouchGestures(input: { container: HTMLElement; term: Terminal; tap: (press: Press) => void }) {
  const { container, term } = input
  let state: GestureState = GESTURE_IDLE

  const scroll = (steps: number, touch: Touch) => {
    // Whole rows only: ghostty-web leaves stale text in a row when the viewport is between two.
    if (!term.wasmTerm?.hasMouseTracking() && !term.wasmTerm?.isAlternateScreen())
      return term.scrollToLine(Math.floor(term.getViewportY()) + steps)

    // Full-screen apps scroll themselves; ghostty-web sends them the wheel as mouse reports or arrow keys.
    for (let count = Math.abs(steps); count > 0; count--)
      term.renderer?.getCanvas().dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: steps > 0 ? -WHEEL_TICK : WHEEL_TICK,
          clientX: touch.clientX,
          clientY: touch.clientY,
          bubbles: true,
          cancelable: true,
        }),
      )
  }

  const dispatch = (event: GestureEvent) => {
    const next = transitionGesture(state, event)
    state = next.state

    return next.action
  }

  const cancel = () => void dispatch({ type: "cancel" })

  const move = (event: TouchEvent) => {
    const touch = event.changedTouches[0]
    const row = term.renderer?.charHeight

    if (!touch || !row) return

    const action = dispatch({
      type: "move",
      x: touch.clientX,
      y: touch.clientY,
      time: event.timeStamp,
      step: term.wasmTerm?.hasMouseTracking() ? row * REPORT_ROWS : row,
    })

    if (action?.type === "scroll") scroll(action.steps, touch)
  }

  // On the document, to notice a second finger that lands outside the terminal.
  makeEventListener(
    document,
    "touchstart",
    (event) => {
      const touch = event.touches[0]

      if (!touch || event.touches.length > 1) return cancel()

      if (!(event.target instanceof Node) || !container.contains(event.target)) return

      const point = { x: touch.clientX, y: touch.clientY }

      dispatch({
        type: "press",
        press: {
          ...point,
          time: event.timeStamp,
          link: terminalLinkAt(term, point),
          bottom: point.y >= container.getBoundingClientRect().bottom - KEYBOARD_AREA,
        },
      })
    },
    { capture: true, passive: true },
  )

  makeEventListener(container, "touchmove", move, { passive: true })

  // In the capture phase, before ghostty-web's listener on the canvas focuses the textarea. Focus and new windows need
  // the user's gesture, so both happen in this event.
  makeEventListener(
    container,
    "touchend",
    (event) => {
      if (event.cancelable) event.preventDefault()
      event.stopPropagation()
      // The browser may report a short, quick movement only here.
      move(event)
      const action = dispatch({ type: "release", time: event.timeStamp })

      if (action?.type === "tap") input.tap(action.press)
    },
    { capture: true, passive: false },
  )

  makeEventListener(container, "touchcancel", cancel)

  // ghostty-web makes the container editable for browser extensions; a phone would open the keyboard for it on a hold.
  container.setAttribute("contenteditable", "false")
  onCleanup(() => container.setAttribute("contenteditable", "true"))

  return cancel
}

/**
 * The link at a point of the terminal's canvas, read from its cells, so it needs no hover.
 */
function terminalLinkAt(terminal: Terminal, point: { x: number; y: number }): TerminalLink | undefined {
  const screen = terminal.wasmTerm
  const renderer = terminal.renderer

  if (!screen || !renderer) return

  const box = renderer.getCanvas().getBoundingClientRect()
  const col = Math.floor((point.x - box.left) / renderer.charWidth)
  const viewRow = Math.floor((point.y - box.top) / renderer.charHeight)

  if (col < 0 || col >= terminal.cols || viewRow < 0 || viewRow >= terminal.rows) return

  const buffer = terminal.buffer.active
  const history = buffer.type === "alternate" ? 0 : screen.getScrollbackLength()
  const row = history - Math.max(0, Math.floor(terminal.getViewportY())) + viewRow

  return findTerminalLink(
    {
      history,
      line: (y) => buffer.getLine(y),
      uri: (x, y) => (y < history ? screen.getScrollbackHyperlinkUri(y, x) : screen.getHyperlinkUri(y - history, x)),
    },
    col,
    row,
  )
}

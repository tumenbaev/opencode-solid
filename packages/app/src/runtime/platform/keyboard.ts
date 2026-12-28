import { makeEventListener } from "@solid-primitives/event-listener"
import { onCleanup, onMount } from "solid-js"
import { KEYBOARD_CLOSED, transitionKeyboard, type KeyboardViewportEvent } from "./keyboard-machine"
import { MOBILE } from "./layout"

const STORAGE_KEY = "opencode.keyboard.viewport"

// Longer than the keyboard's animation, so the height measured then is final. A hardware keyboard has none, and the
// space must not stay reserved for it.
const RESERVE_TIMEOUT_MS = 1000

// Ignore browser chrome on phones. Pinch zoom alone isn't a keyboard.
export function keyboardInset(viewport: VisualViewport, threshold = 100) {
  const covered = document.documentElement.clientHeight - viewport.height * viewport.scale
  return covered > threshold ? covered : 0
}

let reserve = (_field: HTMLElement) => false
let reserved = () => false

/**
 * Lays a portrait phone out for the keyboard before it opens. Call it in the user's gesture, right before focusing with
 * `preventScroll`: with the caret already above the keyboard, WebKit has no reason to pan the page.
 *
 * @param field - The field about to be focused, which decides the keyboard's height.
 * @returns Whether it reserved the space: false when the keyboard is up, its height is unknown, or on other layouts.
 */
export const reserveKeyboard = (field: HTMLElement) => reserve(field)

/**
 * Call it after placing the caret in a field focused for `reserveKeyboard`. WebKit focuses an editable again when its
 * selection changes, without `preventScroll`, and would pan the page to center the caret; its last focus request wins.
 * Without reserved space, that pan is what uncovers the field.
 */
export const keepReservedLayout = (field: HTMLElement) => {
  if (reserved()) field.focus({ preventScroll: true })
}

const isEditable = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input:not([readonly]), textarea:not([readonly])"))

// The composer and the terminal. Search and rename fields keep the native pan.
const isWritingField = (target: HTMLElement) => target.isContentEditable || target.matches("textarea")

// iOS adds a suggestions row above the keys only for fields with autocorrection, so the two heights differ.
type KeyboardKind = "plain" | "suggestions"
type SavedHeights = { readonly width: number } & { readonly [kind in KeyboardKind]?: number }

const keyboardKind = (field: HTMLElement): KeyboardKind =>
  field.getAttribute("autocorrect") === "off" ? "plain" : "suggestions"

function loadSaved(): SavedHeights | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")

    if (!value || typeof value !== "object" || !("width" in value) || typeof value.width !== "number") return

    return {
      width: value.width,
      plain: "plain" in value && typeof value.plain === "number" ? value.plain : undefined,
      suggestions: "suggestions" in value && typeof value.suggestions === "number" ? value.suggestions : undefined,
    }
  } catch {
    return
  }
}

const canScrollY = (element: Element) =>
  element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY)

export function KeyboardInsets() {
  onMount(() => {
    const viewport = window.visualViewport
    const app = document.getElementById("root")

    if (!viewport || !app) return
    const root = document.documentElement
    const mobile = window.matchMedia(MOBILE)
    const touch = window.matchMedia("(any-pointer: coarse)")
    const portrait = window.matchMedia("(orientation: portrait)")
    const phone = () => mobile.matches && touch.matches && portrait.matches
    let state = KEYBOARD_CLOSED
    let timer: ReturnType<typeof setTimeout> | undefined
    let touchStart: { x: number; y: number } | undefined
    // The height above the last keyboard of each kind, which the next one is expected to leave.
    let saved = loadSaved()

    const savedHeight = (field: HTMLElement) =>
      saved?.width === root.clientWidth ? saved[keyboardKind(field)] : undefined

    const save = (field: HTMLElement, height: number | undefined) => {
      if (savedHeight(field) === height) return
      const width = root.clientWidth
      saved = { ...(saved?.width === width ? saved : undefined), width, [keyboardKind(field)]: height }

      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
      } catch {
        // Without storage, the height is measured again after a reload.
      }
    }

    // iOS lets a drag pan the page while a keyboard covers part of it, which would uncover the space behind it. Only
    // drags that start in a scroller go through. A page that is panned already can still be dragged back.
    const holdPage = (event: TouchEvent) => {
      const touch = event.touches[0]

      if (!event.cancelable || !touch || !touchStart || event.touches.length > 1 || viewport.pageTop > 1) return

      if (Math.abs(touch.clientY - touchStart.y) <= Math.abs(touch.clientX - touchStart.x)) return

      for (let node = event.target instanceof Element ? event.target : null; node; node = node.parentElement) {
        if (node === app) break

        if (canScrollY(node)) return
      }
      event.preventDefault()
    }

    const dispatch = (event: KeyboardViewportEvent) => {
      const previous = state
      state = transitionKeyboard(previous, event)

      if (state === previous) return
      clearTimeout(timer)

      if (state.type === "reserved") timer = setTimeout(expire, RESERVE_TIMEOUT_MS)

      // Listens only meanwhile: a listener that can cancel touches delays native scrolling.
      if (state.type === "closed") document.removeEventListener("touchmove", holdPage)
      else document.addEventListener("touchmove", holdPage, { passive: false })
    }

    const measure = () => (keyboardInset(viewport) ? viewport.height * viewport.scale : undefined)

    const expire = () => {
      const height = measure()
      const active = document.activeElement

      // No keyboard came, so don't expect one next time either; the next keyboard is measured again.
      if (isEditable(active)) save(active, height)
      dispatch({ type: "timed-out", height })
      sync()
    }

    const reset = () => {
      app.style.removeProperty("height")
      root.style.removeProperty("--keyboard-top")
      root.style.removeProperty("--safe-area-inset-bottom")
    }

    const paint = (height: string, covered: number) => {
      app.style.height = height
      // Fixed overlays need the visible top edge even when the shell pans natively.
      root.style.setProperty("--keyboard-top", `${Math.max(0, Math.min(viewport.offsetTop, covered))}px`)
      root.style.setProperty("--safe-area-inset-bottom", "0px")
    }

    const sync = (event?: Event) => {
      // Focus is moving to another field, whose focusin follows in this task.
      if (phone() && event instanceof FocusEvent && event.type === "focusout" && isEditable(event.relatedTarget)) return

      const active = document.activeElement

      if (!isEditable(active)) {
        dispatch({ type: "released" })

        return reset()
      }

      // The iPad hardware keyboard leaves only a small shortcut bar.
      const covered = keyboardInset(viewport, touch.matches && !mobile.matches ? 32 : undefined)

      if (phone() && isWritingField(active)) {
        const height = measure()

        // Reports during a reservation can be partial; its timeout saves the final height. A focus change still
        // measures the previous field's keyboard.
        if (height && state.type !== "reserved" && event?.type !== "focusin") save(active, height)
        dispatch({ type: event?.type === "focusin" ? "focused" : "measured", height })
      } else dispatch({ type: "released" })

      if (state.type !== "closed") return paint(`${state.height}px`, covered)

      if (!covered) return reset()
      // A phone that reserved nothing pans to the caret natively. Larger layouts fit the visible viewport.
      paint(mobile.matches ? "" : `${viewport.height * viewport.scale}px`, covered)
    }

    reserved = () => state.type !== "closed"
    reserve = (field) => {
      const height = savedHeight(field)

      if (state.type !== "closed" || !phone() || !height) return false

      // Where the browser already resizes the page for the keyboard, nothing is left to reserve.
      if (height >= root.clientHeight) return false

      // Up already. With nothing focused, the last keyboard is still leaving and this one replaces it.
      if (isEditable(document.activeElement) && keyboardInset(viewport)) return false
      dispatch({ type: "reserve", height })
      paint(`${height}px`, 0)

      return true
    }

    sync()
    makeEventListener(viewport, "resize", sync)
    makeEventListener(viewport, "scroll", sync)
    makeEventListener(window, "resize", sync)
    makeEventListener(document, "focusin", sync)
    makeEventListener(document, "focusout", sync)
    makeEventListener(
      document,
      "touchstart",
      (event) => {
        const touch = event.touches[0]
        touchStart = touch && { x: touch.clientX, y: touch.clientY }
      },
      { passive: true, capture: true },
    )
    onCleanup(() => {
      reserve = (_field) => false
      reserved = () => false
      document.removeEventListener("touchmove", holdPage)
      clearTimeout(timer)
      reset()
    })
  })

  return null
}

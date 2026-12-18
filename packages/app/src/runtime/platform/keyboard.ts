import { makeEventListener } from "@solid-primitives/event-listener"
import { onCleanup, onMount } from "solid-js"
import { MOBILE } from "./layout"

// Ignore browser chrome on phones. Pinch zoom alone isn't a keyboard.
export function keyboardInset(viewport: VisualViewport, threshold = 100) {
  const covered = document.documentElement.clientHeight - viewport.height * viewport.scale
  return covered > threshold ? covered : 0
}

export function KeyboardInsets() {
  onMount(() => {
    const viewport = window.visualViewport
    const app = document.getElementById("root")

    if (!viewport || !app) return
    const root = document.documentElement
    const mobile = window.matchMedia(MOBILE)
    const touch = window.matchMedia("(any-pointer: coarse)")

    const reset = () => {
      app.style.removeProperty("height")
      root.style.removeProperty("--keyboard-top")
      root.style.removeProperty("--safe-area-inset-bottom")
    }

    const sync = () => {
      const active = document.activeElement

      const editing =
        active instanceof HTMLElement &&
        (active.isContentEditable || active.matches("input:not([readonly]), textarea:not([readonly])"))

      if (!editing) return reset()

      // The iPad hardware keyboard leaves only a small shortcut bar.
      const covered = keyboardInset(viewport, touch.matches && !mobile.matches ? 32 : undefined)
      if (!covered) return reset()

      // WebKit can also pan to the caret. Fit the entire shell, not just the draft
      // toolbar, between the visible top edge and the keyboard.
      const top = Math.max(0, Math.min(viewport.offsetTop, covered))
      app.style.height = `${viewport.height * viewport.scale}px`
      // Share the pan between the shell and fixed overlays portalled to body.
      root.style.setProperty("--keyboard-top", `${top}px`)
      root.style.setProperty("--safe-area-inset-bottom", "0px")
    }

    sync()
    makeEventListener(viewport, "resize", sync)
    makeEventListener(viewport, "scroll", sync)
    makeEventListener(window, "resize", sync)
    makeEventListener(document, "focusin", sync)
    makeEventListener(document, "focusout", sync)
    onCleanup(reset)
  })

  return null
}

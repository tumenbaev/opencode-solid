import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createMemo, type Accessor } from "solid-js"
import { createTouchMobile } from "@/runtime/platform/layout"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettings } from "@/settings/model"
import type { SessionModel } from "../model"
import { IDLE_TAP, transitionReadingTap, type ReadingTap } from "./reading-tap-machine"

export function createImmersiveReading(session: SessionModel) {
  const platform = usePlatform()
  const touch = createTouchMobile()
  const settings = useSettings()

  return createMemo(
    () =>
      platform.platform === "web" &&
      touch() &&
      settings.general.immersiveReading() &&
      !session.data.isChild() &&
      session.history.messages().length > 0,
  )
}

const interactive =
  'a,button,input,textarea,select,label,summary,video,audio,[contenteditable],[role="button"],[role="link"],[role="tab"],[role="checkbox"],[data-prevent-autofocus]'

export function bindReadingTaps(input: {
  enabled: Accessor<boolean>
  scroller: Accessor<HTMLElement | undefined>
  reading: Accessor<boolean>
  compose: () => void
  tabs: () => void
  dismiss: () => void
}) {
  createEffect(() => {
    if (!input.enabled()) return
    const root = input.scroller()
    if (!root) return
    let state: ReadingTap = IDLE_TAP
    const cancel = () => {
      state = transitionReadingTap(state, { type: "cancel" }).state
    }
    const claimed = (event: MouseEvent) =>
      event.defaultPrevented ||
      window.getSelection()?.isCollapsed === false ||
      event.composedPath().some((node) => node instanceof Element && node.matches(interactive))

    // Never put a hit target over the transcript. Native scrolling cancels the pointer, and only an
    // unclaimed browser click can open the keyboard (synchronously, as required by iOS).
    makeEventListener(root, "pointerdown", (event) => {
      const reading = input.reading()
      if (!event.isPrimary || event.button !== 0 || (reading && claimed(event))) return cancel()
      const box = root.getBoundingClientRect()
      state = transitionReadingTap(state, {
        type: "press",
        x: event.clientX,
        y: event.clientY,
        time: event.timeStamp,
        middle: box.left + box.width / 2,
        bottom: box.bottom - (parseFloat(getComputedStyle(root).scrollPaddingBottom) || 0),
        reading,
      }).state
    })
    makeEventListener(root, "pointercancel", cancel)
    makeEventListener(root, "contextmenu", cancel)
    makeEventListener(root, "click", (event) => {
      if (!event.detail) return cancel()
      const result = transitionReadingTap(state, {
        type: "click",
        x: event.clientX,
        y: event.clientY,
        time: event.timeStamp,
      })
      state = result.state
      if (result.action === "dismiss") input.dismiss()
      else if (result.action && input.reading() && !claimed(event)) input[result.action]()
    })
  })
}

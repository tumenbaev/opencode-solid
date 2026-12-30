import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { Textarea } from "@opencode/ui/textarea"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createSignal, getOwner, onCleanup, runWithOwner, Show, untrack } from "solid-js"
import { Portal } from "solid-js/web"
import { pasteMenu, pasteMoved, pastePress, transitionPaste, type PasteEvent, type PasteState } from "./paste-machine"
import { LONG_PRESS_MS } from "./touch-gesture-machine"

async function readClipboard() {
  return navigator.clipboard?.readText?.()
}

/** A touch-only menu that leaves focus, and the software keyboard, as they are. */
export function TerminalPaste(props: {
  container: HTMLElement
  paste: (text: string) => void
  /** The menu took over the press, which must not also tap or scroll. */
  onHold: () => void
}) {
  const plugin = usePlugin()
  const owner = getOwner()
  const [state, setState] = createSignal<PasteState>({ type: "idle" })
  const menu = () => pasteMenu(state())
  let popup: HTMLDivElement | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined

  const dispatch = (event: PasteEvent) => {
    const current = untrack(state)
    const next = transitionPaste(current, event)

    if (next === current) return false
    clearTimeout(timeout)
    setState(next)

    if (event.type === "held") props.onHold()

    return true
  }

  const dismiss = () => dispatch({ type: "dismiss" })
  const release = () => dispatch({ type: "release" })
  onCleanup(dismiss)

  makeEventListener(props.container, "pointerdown", (event) => {
    if (event.pointerType !== "touch" || !event.isPrimary || !(event.target instanceof HTMLCanvasElement)) return
    const attempt = Symbol()
    dispatch({ type: "down", point: { x: event.clientX, y: event.clientY }, attempt })
    timeout = setTimeout(() => dispatch({ type: "held", attempt }), LONG_PRESS_MS)
  })

  makeEventListener(props.container, "pointermove", (event) => {
    if (pasteMoved(state(), event.clientX, event.clientY)) release()
  })
  makeEventListener(props.container, "pointerup", release)
  makeEventListener(props.container, "pointercancel", release)

  // Android may fire contextmenu before the timer. Get there before Ghostty moves its textarea under the finger.
  makeEventListener(
    props.container,
    "contextmenu",
    (event) => {
      const press = pastePress(state())

      if (!press && !menu()) return
      event.preventDefault()
      event.stopPropagation()
      if (press) dispatch({ type: "held", attempt: press.attempt })
    },
    true,
  )

  makeEventListener(props.container, "focusout", dismiss)
  makeEventListener(props.container, "beforeinput", dismiss)
  makeEventListener(
    props.container,
    "keydown",
    (event) => {
      if (menu() && event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
      }
      dismiss()
    },
    true,
  )

  createKeyed(
    () => !!(pastePress(state()) || menu()),
    () => {
      makeEventListener(window, "blur", dismiss)
      makeEventListener(
        document,
        "pointerdown",
        (event) => {
          if (event.target instanceof Node && popup?.contains(event.target)) return
          dismiss()
        },
        true,
      )
    },
  )

  const requestPaste = () => {
    const attempt = Symbol()
    const focused = document.activeElement

    if (!dispatch({ type: "paste", attempt })) return

    const finish = (text?: string) => {
      if (plugin.signal.aborted || !dispatch({ type: "read", attempt })) return
      // Without a keyboard nothing had focus, so also check that the terminal still shows.
      if (document.activeElement !== focused || !props.container.getClientRects().length) return
      if (text) return props.paste(text)

      runWithOwner(owner, () =>
        plugin.dialogs.open((dialog) => <ManualPaste send={props.paste} close={dialog.close} />),
      )
    }

    timeout = setTimeout(finish, 15_000)
    void readClipboard().then(finish, () => finish())
  }

  return (
    <Show when={menu()}>
      {(point) => (
        <Portal>
          <div
            ref={(element) => {
              popup = element
              onCleanup(() => {
                popup = undefined
              })
            }}
            role="menu"
            aria-label={plugin.t("paste.title")}
            data-prevent-autofocus
            class="fixed left-0 z-50 rounded-lg bg-v2-background-bg-layer-01 shadow-[var(--v2-elevation-raised)] select-none"
            style={{
              top: `clamp(8px, ${point().y < 72 ? point().y + 24 : point().y - 68}px, 100dvh - 52px)`,
              transform: `translateX(clamp(8px, ${point().x}px - 50%, 100vw - 100% - 8px))`,
            }}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Button
              role="menuitem"
              variant="ghost"
              class="h-11 min-w-20 rounded-lg px-4 text-[15px]"
              onClick={requestPaste}
            >
              {plugin.t("paste")}
            </Button>
          </div>
        </Portal>
      )}
    </Show>
  )
}

// A real textarea gets the system Paste menu even on HTTP or when clipboard access was denied.
function ManualPaste(props: { send: (text: string) => void; close: () => void }) {
  const plugin = usePlugin()
  const [text, setText] = createSignal("")
  const submit = () => {
    if (!text()) return
    props.send(text())
    props.close()
  }

  return (
    <Dialog fit>
      <DialogHeader hideClose>
        <DialogTitle>{plugin.t("paste.title")}</DialogTitle>
      </DialogHeader>
      <DialogBody class="px-4">
        <Textarea
          class="!w-full"
          aria-label={plugin.t("paste.title")}
          placeholder={plugin.t("paste.placeholder")}
          autofocus
          autocapitalize="off"
          autocorrect="off"
          spellcheck={false}
          onInput={(event) => setText(event.currentTarget.value)}
        />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={props.close}>
          {plugin.t("common.cancel")}
        </Button>
        <Button variant="contrast" disabled={!text()} onClick={submit}>
          {plugin.t("paste")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

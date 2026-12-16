import { createSignal, onCleanup } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { useLanguage } from "@/runtime/i18n/language"
import {
  INITIAL_MOBILE_STOP_STATE,
  selectMobileStopPending,
  transitionMobileStop,
  type MobileStopEvent,
} from "./mobile-stop-machine"

const DOUBLE_TAP_MS = 400
const STOP_TIMEOUT_MS = 10_000

export function MobileSessionStop(props: { stop: () => void | false | Promise<void> }) {
  const language = useLanguage()
  const [state, setState] = createSignal(INITIAL_MOBILE_STOP_STATE)
  const pending = () => selectMobileStopPending(state())
  let timer: ReturnType<typeof setTimeout> | undefined

  const dispatch = (event: MobileStopEvent) => setState((current) => transitionMobileStop(current, event))

  onCleanup(() => {
    clearTimeout(timer)
    dispatch({ type: "disposed" })
  })

  const stop = async () => {
    const previous = state()
    const next = dispatch({ type: "pressed" })

    if (next === previous || next.type !== "pending") return
    const release = () => dispatch({ type: "released", attempt: next.attempt })
    const started = performance.now()
    timer = setTimeout(release, STOP_TIMEOUT_MS)

    try {
      await props.stop()
    } finally {
      // A completion after timeout, disposal or another press must not touch the newer timer.
      if (state() === next) {
        clearTimeout(timer)
        timer = setTimeout(release, Math.max(0, DOUBLE_TAP_MS - (performance.now() - started)))
      }
    }
  }

  return (
    <IconButton
      type="button"
      variant="ghost"
      size="large"
      class="h-10 w-11 self-start shrink-0 pb-2 touch-manipulation [app-region:no-drag]"
      classList={{ "opacity-50": pending() }}
      icon={<Icon name="stop" />}
      aria-label={language.t("command.prompt.stop")}
      aria-disabled={pending() || undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void stop().catch(() => undefined)}
    />
  )
}

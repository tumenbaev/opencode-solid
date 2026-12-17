import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import { useLocation, useNavigate } from "@solidjs/router"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettingsSurface } from "@/settings/surface"
import { useProjectNavigation } from "@/shell/project-navigation"
import { tabHref, useTabs } from "@/shell/tabs/tabs"
import {
  INITIAL_TITLEBAR_HISTORY_STATE,
  transitionTitlebarHistory,
  type TitlebarHistoryEffect,
  type TitlebarHistoryEvent,
} from "./history-machine"

/** On web, commands and native gestures traverse the very same entries. */
export function createTitlebarHistory() {
  const navigate = useNavigate()
  const location = useLocation()
  if (usePlatform().platform === "web") {
    return {
      back: () => {
        if (location.pathname !== "/") navigate(-1)
      },
      forward: () => navigate(1),
    }
  }

  // The desktop memory router does not retain location state on traversal.
  const projectNavigation = useProjectNavigation()

  const settings = useSettingsSurface()

  const tabs = useTabs()

  const [historyState, setHistoryState] = createSignal(INITIAL_TITLEBAR_HISTORY_STATE)
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  const path = () => `${location.pathname}${location.search}${location.hash}`

  const dispatch = (event: TitlebarHistoryEvent) => {
    const result = transitionTitlebarHistory(untrack(historyState), event)
    setHistoryState(result.state)
    result.effects.forEach(run)
  }

  const run = (effect: TitlebarHistoryEffect) => {
    clearTimeout(settleTimer)
    settleTimer = undefined

    if (effect.type === "timer.clear") return
    settleTimer = setTimeout(
      () => dispatch({ type: "traverse.timed-out", attempt: effect.attempt, currentUrl: untrack(path) }),
      effect.timeoutMs,
    )
    navigate(effect.to.url, { replace: true, state: effect.to.state })
  }

  createEffect(() => {
    const current = { url: path(), state: location.state }
    untrack(() => dispatch({ type: "location.changed", current }))
  })

  onCleanup(() => dispatch({ type: "disposed" }))

  return {
    back: () => {
      if (!projectNavigation() || !settings.active()) return dispatch({ type: "back" })
      const source = settings.route()

      const tab = tabs.restoreReady() && tabs.restoreTab(source)

      dispatch({ type: "back", destination: tab ? { url: tabHref(tab) } : { url: "/", state: { source } } })
    },
    forward: () => dispatch({ type: "forward" }),
  }
}

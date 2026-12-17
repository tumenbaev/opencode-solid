import { useBeforeLeave, useNavigate } from "@solidjs/router"
import { onCleanup } from "solid-js"
import { stripBasePath, withBasePath } from "@/runtime/platform/base-path"
import {
  parentsOf,
  screenKey,
  screenParents,
  transitionBranch,
  type BranchEvent,
  type BranchState,
  type ScreenState,
} from "./history-machine"

/** Register before the router: it must read the final URL rather than mount Home in the
 * middle of a switch. Window popstate listeners can run in registration order even in capture. */
export function createBrowserBranch() {
  let branch: BranchState = { status: "idle" }
  let timer: ReturnType<typeof setTimeout> | undefined

  const popped = () => dispatch({ type: "pop", home: stripBasePath(location.pathname) === "/" })
  const dispatch = (event: BranchEvent) => {
    const { state, effect } = transitionBranch(branch, event)
    branch = state
    if (!effect) return
    if (effect.type === "go") {
      timer = setTimeout(() => dispatch({ type: "timeout" }), 1000)
      history.go(effect.delta)

      return
    }

    clearTimeout(timer)
    if (effect.type === "push") history.pushState(effect.destination.state, "", withBasePath(effect.destination.url))
  }
  window.addEventListener("popstate", popped)
  onCleanup(() => {
    window.removeEventListener("popstate", popped)
    dispatch({ type: "dispose" })
  })

  return dispatch
}

export function installScreenHistory(browser: ReturnType<typeof createBrowserBranch> | undefined) {
  const navigate = useNavigate()
  useBeforeLeave((event) => {
    // Numeric moves are native traversal. A tagged destination is our own reissued navigation
    // (or a desktop Back/Forward restoring a saved entry).
    if (typeof event.to !== "string" || event.defaultPrevented || parentsOf(event.options?.state)) return
    const from = screenKey(event.from.pathname + event.from.search)
    const to = screenKey(event.to)

    if (!from || !to) return
    const parents = parentsOf(event.from.state) ?? (from === "/" ? [] : ["/"])
    const input = event.options?.state as ScreenState | undefined
    const next = screenParents(from, parents, to, !!input?.subagent)
    const state = { ...input, opencodeParents: next }
    event.preventDefault()

    if (browser && next.length < parents.length) {
      if (parents[next.length] === to) return navigate(next.length - parents.length)

      return browser({ type: "switch", depth: parents.length, destination: { url: event.to, state } })
    }

    navigate(event.to, {
      ...event.options,
      resolve: false,
      replace: next.length <= parents.length || (!browser && event.options?.replace),
      state,
    })
  })
}

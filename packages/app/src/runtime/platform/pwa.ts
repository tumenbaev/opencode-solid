import { saveCurrentDepth, useLocation } from "@solidjs/router"
import { createEffect } from "solid-js"
import { isSessionPath, parentsOf, screenKey, type ScreenState } from "@/shell/routes/history-machine"
import { stripBasePath, withBasePath } from "./base-path"

const LAST_ROUTE_KEY = "opencode.pwa.last-route"

export function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true)
  )
}

/** Seed direct links before the router mounts. An entry we already seeded survives reload. */
export function prepareBrowserHistory(standalone: boolean) {
  const path = stripBasePath(location.pathname)
  if (path === "/") {
    if (standalone && !location.search && !location.hash) restorePwaRoute()
    return
  }
  if (!screenKey(path) || parentsOf(history.state)) return

  const url = location.href
  const state = history.state
  history.replaceState({ _depth: state?._depth }, "", withBasePath("/"))
  pushScreen(url, state)
}

function pushScreen(url: string, state?: ScreenState) {
  history.pushState({ ...state, _depth: undefined, opencodeParents: ["/"] }, "", url)
  saveCurrentDepth()
}

function restorePwaRoute() {
  try {
    const value = localStorage.getItem(LAST_ROUTE_KEY)

    if (!value) return
    const url = new URL(value, location.origin)

    if (url.origin !== location.origin || url.searchParams.has("auth_token") || url.hash.startsWith("#pair=")) return

    if (url.pathname !== "/" && url.pathname !== "/new-session" && !isSessionPath(url.pathname)) return
    const target = withBasePath(url.pathname) + url.search + url.hash
    if (url.pathname === "/") history.replaceState(history.state, "", target)
    else pushScreen(target)
  } catch {
    // Storage may be unavailable; keep the launch URL in that case.
  }
}

export function PwaRoutePersistence() {
  const location = useLocation<ScreenState>()
  createEffect(() => {
    if (location.hash.startsWith("#pair=") || location.query.auth_token !== undefined) return
    // Restore a subagent's root session rather than reopen a child without its parent.
    const root = parentsOf(location.state)?.find(isSessionPath)
    const value = root ?? location.pathname + location.search + location.hash

    try {
      localStorage.setItem(LAST_ROUTE_KEY, value)
    } catch {
      // Navigation must still work when storage is unavailable or full.
    }
  })

  return null
}

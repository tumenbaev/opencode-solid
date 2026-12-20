import type { OpenOptions, PanelState } from "@opencode/plugin/gui"

/**
 * Where a panel key stands in a session, as `Layout.state` reports it. A New tab view shown in the key's pane covers
 * the tab the pane selects: that tab is still in the strip, but it is not the one its pane shows.
 */
export function selectPanelState(input: {
  /** The key is in the session's strip. */
  readonly stored: boolean
  /** The key is the tab its pane selects. */
  readonly selected: boolean
  /** A New tab view shows in the key's pane, over the tab the pane selects. */
  readonly covered: boolean
  /** The key's pane is on screen. */
  readonly paneOpen: boolean
}): PanelState {
  if (!input.selected || input.covered) return input.stored ? "open" : "closed"

  return input.paneOpen ? "visible" : "active"
}

/** A narrow-screen view selected for a session that is not routed waits this long for the navigation that routes it. */
export const MOBILE_VIEW_PENDING_TTL_MS = 5_000

/** An open-project request waits this long for its server to be listed (e.g. an SSH server connecting). */
export const PROJECT_REQUEST_TTL_MS = 30_000

/** The panel whose toggle may close each region. Visibility itself belongs to the window layout. */
export type SideRegionState = ReadonlyMap<string, string>

export type SideRegionEvent =
  /** The tracked sessions whose side region is still open. */
  | { readonly type: "sync"; readonly opened: ReadonlySet<string> }
  | {
      readonly type: "panel.opened"
      readonly session: string
      readonly key: string
      readonly via: "open" | "toggle"
      readonly placement: NonNullable<OpenOptions["tab"]>
      readonly wasOpen: boolean
      readonly nowOpen: boolean
    }
  /** `Layout.toggle` closed a visible panel; `empty` when the session's strip has no stored tab left. */
  | { readonly type: "panel.closed"; readonly session: string; readonly key: string; readonly empty: boolean }

export type SideRegionEffect = { readonly type: "close.side"; readonly session: string }

export type SideRegionTransition = { readonly state: SideRegionState; readonly effects: readonly SideRegionEffect[] }

export function createSideRegionState(): SideRegionState {
  return new Map()
}

export function transitionSideRegion(state: SideRegionState, event: SideRegionEvent): SideRegionTransition {
  if (event.type === "sync") {
    let next: Map<string, string> | undefined
    for (const session of state.keys()) {
      if (event.opened.has(session)) continue
      next ??= new Map(state)
      next.delete(session)
    }
    return { state: next ?? state, effects: [] }
  }

  const owner = state.get(event.session)

  if (event.type === "panel.closed") {
    if (!event.empty || owner !== event.key) return { state, effects: [] }

    return { state: without(state, event.session), effects: [{ type: "close.side", session: event.session }] }
  }

  if (event.nowOpen && !event.wasOpen && event.via === "toggle")
    return { state: new Map(state).set(event.session, event.key), effects: [] }

  // Only a quiet append or reopening the owner preserves its claim on an already open region.
  const preserve = event.via === "open" && (event.placement === "append" || owner === event.key)
  if (!owner || (event.wasOpen && event.nowOpen && preserve)) return { state, effects: [] }

  return { state: without(state, event.session), effects: [] }
}

function without(state: SideRegionState, session: string) {
  const next = new Map(state)
  next.delete(session)

  return next
}

/**
 * The narrow-screen view for one routing visit. `pending` is a view selected for a session that is not routed (e.g. a
 * file link that opens Files on another session): it belongs to the next visit only if that visit routes its session
 * within `MOBILE_VIEW_PENDING_TTL_MS`. `attempt` names the latest pending view, whose expiry alone applies.
 */
export type MobileViewState =
  | { readonly status: "conversation"; readonly attempt: number }
  | { readonly status: "active"; readonly attempt: number; readonly session: string; readonly view: string }
  | { readonly status: "pending"; readonly attempt: number; readonly session: string; readonly view: string }
  | { readonly status: "disposed" }

export type MobileViewEvent =
  | { readonly type: "select"; readonly session: string; readonly view: string; readonly routed: string | undefined }
  | { readonly type: "route.changed"; readonly routed: string | undefined }
  | { readonly type: "expire"; readonly attempt: number }
  | { readonly type: "disposed" }

export type MobileViewEffect =
  | { readonly type: "schedule.expire"; readonly attempt: number; readonly timeoutMs: number }
  | { readonly type: "cancel.expire" }

export type MobileViewTransition = { readonly state: MobileViewState; readonly effects: readonly MobileViewEffect[] }

export function createMobileViewState(): MobileViewState {
  return { status: "conversation", attempt: 0 }
}

export function transitionMobileView(state: MobileViewState, event: MobileViewEvent): MobileViewTransition {
  if (state.status === "disposed") return { state, effects: [] }
  const cancel: MobileViewEffect[] = state.status === "pending" ? [{ type: "cancel.expire" }] : []

  if (event.type === "disposed") return { state: { status: "disposed" }, effects: cancel }

  if (event.type === "select") {
    if (event.view === "session")
      return {
        state: state.status === "conversation" ? state : { status: "conversation", attempt: state.attempt },
        effects: cancel,
      }

    if (event.session === event.routed)
      return {
        state: { status: "active", attempt: state.attempt, session: event.session, view: event.view },
        effects: cancel,
      }
    const attempt = state.attempt + 1

    return {
      state: { status: "pending", attempt, session: event.session, view: event.view },
      effects: [...cancel, { type: "schedule.expire", attempt, timeoutMs: MOBILE_VIEW_PENDING_TTL_MS }],
    }
  }

  if (event.type === "expire") {
    if (state.status !== "pending" || event.attempt !== state.attempt) return { state, effects: [] }

    return { state: { status: "conversation", attempt: state.attempt }, effects: [] }
  }

  if (state.status === "conversation") return { state, effects: [] }

  if (state.status === "active" && event.routed === state.session) return { state, effects: [] }

  // The navigation that follows a pending view starts its visit; any other visit reads as the conversation.
  if (state.status === "pending" && event.routed === state.session)
    return {
      state: { status: "active", attempt: state.attempt, session: state.session, view: state.view },
      effects: cancel,
    }

  return { state: { status: "conversation", attempt: state.attempt }, effects: cancel }
}

/** The view the mounted session shows on a narrow screen; `"session"` is the conversation. */
export function selectMobileView(state: MobileViewState, mounted: string | undefined) {
  return state.status === "active" && state.session === mounted ? state.view : "session"
}

/** One open-project request; a newer request replaces one that still waits for its server. */
export type ProjectRequestState =
  | { readonly status: "idle"; readonly attempt: number }
  | {
      readonly status: "waiting"
      readonly attempt: number
      readonly server: string
      readonly title: string
    }
  | { readonly status: "disposed" }

export type ProjectRequestEvent =
  | { readonly type: "request"; readonly server: string; readonly title: string; readonly listed: boolean }
  | { readonly type: "server.listed"; readonly server: string }
  | { readonly type: "expire"; readonly attempt: number }
  | { readonly type: "disposed" }

export type ProjectRequestEffect =
  | { readonly type: "open.picker"; readonly server: string; readonly title: string }
  | { readonly type: "schedule.expire"; readonly attempt: number; readonly timeoutMs: number }
  | { readonly type: "cancel.expire" }

export type ProjectRequestTransition = {
  readonly state: ProjectRequestState
  readonly effects: readonly ProjectRequestEffect[]
}

export function createProjectRequestState(): ProjectRequestState {
  return { status: "idle", attempt: 0 }
}

export function transitionProjectRequest(
  state: ProjectRequestState,
  event: ProjectRequestEvent,
): ProjectRequestTransition {
  if (state.status === "disposed") return { state, effects: [] }
  const cancel: ProjectRequestEffect[] = state.status === "waiting" ? [{ type: "cancel.expire" }] : []

  if (event.type === "disposed") return { state: { status: "disposed" }, effects: cancel }

  if (event.type === "request") {
    if (event.listed)
      return {
        state: state.status === "idle" ? state : { status: "idle", attempt: state.attempt },
        effects: [...cancel, { type: "open.picker", server: event.server, title: event.title }],
      }
    const attempt = state.attempt + 1

    return {
      state: { status: "waiting", attempt, server: event.server, title: event.title },
      effects: [...cancel, { type: "schedule.expire", attempt, timeoutMs: PROJECT_REQUEST_TTL_MS }],
    }
  }

  if (state.status !== "waiting") return { state, effects: [] }

  if (event.type === "server.listed") {
    if (event.server !== state.server) return { state, effects: [] }

    return {
      state: { status: "idle", attempt: state.attempt },
      effects: [...cancel, { type: "open.picker", server: state.server, title: state.title }],
    }
  }

  if (event.attempt !== state.attempt) return { state, effects: [] }

  return { state: { status: "idle", attempt: state.attempt }, effects: [] }
}

/** The server a waiting request needs listed. */
export function selectWaitingProjectServer(state: ProjectRequestState) {
  return state.status === "waiting" ? state.server : undefined
}

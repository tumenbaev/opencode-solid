// How far the session header gave way so the title fits: the worktree name hides first, then the project name.
// Runs on every resize; steady states are frozen singletons. Keep them in a signal, never a Solid store.
export type HeaderFitState =
  | { readonly status: "full" }
  | { readonly status: "worktree-hidden" }
  | { readonly status: "project-hidden" }

export type HeaderFitMeasuredEvent = {
  readonly type: "measured"
  readonly locationWidth: number
  /** The non-shrinking location trigger may overflow the location's cap. */
  readonly triggerWidth: number
  readonly titleBoxWidth: number
  /** What the title section's content needs. */
  readonly titleWidth: number
  readonly projectWidth: number
  readonly worktreeWidth: number
  readonly hasWorktree: boolean
  /** The location's maximum width. */
  readonly limit: number
}

export const INITIAL_HEADER_FIT_STATE: HeaderFitState = Object.freeze({ status: "full" })

const WORKTREE_HIDDEN: HeaderFitState = Object.freeze({ status: "worktree-hidden" })

const PROJECT_HIDDEN: HeaderFitState = Object.freeze({ status: "project-hidden" })

export function transitionHeaderFit(state: HeaderFitState, event: HeaderFitMeasuredEvent): HeaderFitState {
  // Hidden labels keep their intrinsic width, so fitting never depends on a previous truncation.
  const collapse = headerFitCollapse(state)

  const hidden = (collapse >= 1 ? event.worktreeWidth : 0) + (collapse >= 2 ? event.projectWidth : 0)
  const expanded = event.locationWidth + hidden
  const trigger = event.triggerWidth + hidden
  const available = event.locationWidth + event.titleBoxWidth - event.titleWidth

  // Ancestors can shrink to respect the cap, but the trigger must fit on its own.
  if (trigger <= event.limit && Math.min(expanded, event.limit) <= available) return INITIAL_HEADER_FIT_STATE

  if (
    event.hasWorktree &&
    trigger - event.worktreeWidth <= event.limit &&
    Math.min(expanded - event.worktreeWidth, event.limit) <= available
  ) {
    return WORKTREE_HIDDEN
  }

  return PROJECT_HIDDEN
}

/** 0 shows the whole location, 1 hides the worktree name, 2 also hides the project name. */
export function headerFitCollapse(state: HeaderFitState) {
  if (state.status === "full") return 0

  if (state.status === "worktree-hidden") return 1

  return 2
}

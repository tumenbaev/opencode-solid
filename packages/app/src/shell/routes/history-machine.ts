// The paths below the current screen, not a log of visits. Keep these on the entry itself so
// browser Back, Forward and reload all recover the same ancestry.
export type ScreenState = { opencodeParents?: string[]; subagent?: boolean }

export function isSessionPath(path: string) {
  return /^\/server\/[^/]+\/session\/[^/]+$/.test(path)
}

export function screenKey(url: string) {
  const path = url.split(/[?#]/, 1)[0]!

  if (path === "/new-session") return url.split("#", 1)[0]!
  if (path === "/" || path === "/sessions" || path === "/settings" || path === "/automations" || isSessionPath(path))
    return path
}

export function parentsOf(state: unknown) {
  const parents = (state as ScreenState | null)?.opencodeParents

  if (Array.isArray(parents) && parents.every((path) => typeof path === "string")) return parents
}

export function screenParents(from: string, parents: string[], to: string, child: boolean) {
  if (from === to) return parents
  if (to === "/") return []
  const ancestor = parents.indexOf(to)

  if (ancestor !== -1) return parents.slice(0, ancestor)
  if (to === "/settings" || to === "/automations" || (child && isSessionPath(from) && isSessionPath(to)))
    return [...parents, from]

  return ["/"]
}

// The History API cannot remove entries below the current one. To switch away from a nested
// screen, traverse to Home and push the new session there, discarding the old branch.
type Destination = { url: string; state: ScreenState }
export type BranchState =
  | { status: "idle" }
  | { status: "returning"; destination: Destination }
  | { status: "disposed" }
export type BranchEvent =
  | { type: "switch"; destination: Destination; depth: number }
  | { type: "pop"; home: boolean }
  | { type: "timeout" }
  | { type: "dispose" }

export function transitionBranch(
  state: BranchState,
  event: BranchEvent,
): {
  state: BranchState
  effect?: { type: "go"; delta: number } | { type: "push"; destination: Destination } | { type: "clear" }
} {
  if (state.status === "disposed") return { state }
  if (event.type === "dispose") return { state: { status: "disposed" }, effect: { type: "clear" } }
  if (event.type === "switch")
    return {
      state: { status: "returning", destination: event.destination },
      effect: state.status === "idle" ? { type: "go", delta: -event.depth } : undefined,
    }
  if (state.status === "idle") return { state }

  return {
    state: { status: "idle" },
    effect: event.type === "pop" && event.home ? { type: "push", destination: state.destination } : { type: "clear" },
  }
}

import { describe, expect, test } from "bun:test"
import { headerFitCollapse, INITIAL_HEADER_FIT_STATE, transitionHeaderFit, type HeaderFitState } from "./fit-machine"

// The trigger has 40px of controls, an 80px project and a 100px worktree. Ancestors can shrink, but the trigger cannot.
function measured(
  state: HeaderFitState,
  row: number,
  input: { search?: boolean; worktree?: boolean; limit?: number; ancestors?: number } = {},
) {
  const worktree = input.worktree ?? true
  const collapse = headerFitCollapse(state)
  const trigger = 40 + (collapse < 2 ? 80 : 0) + (worktree && collapse < 1 ? 100 : 0)
  const location = Math.min(trigger + (input.ancestors ?? 0), input.limit ?? Infinity)
  return {
    type: "measured" as const,
    locationWidth: location,
    triggerWidth: trigger,
    titleBoxWidth: Math.max(0, row - location - 146 - (input.search ? 208 : 0)),
    titleWidth: 300,
    projectWidth: 80,
    worktreeWidth: worktree ? 100 : 0,
    hasWorktree: worktree,
    limit: input.limit ?? Infinity,
  }
}

function settle(state: HeaderFitState, row: number, input: Parameters<typeof measured>[2] = {}) {
  const seen: HeaderFitState[] = [state]
  for (let pass = 0; pass < 4; pass++) {
    const current = seen.at(-1) ?? state
    const next = transitionHeaderFit(current, measured(current, row, input))
    if (next === current) return next
    seen.push(next)
  }
  throw new Error(`header kept changing: ${seen.map((item) => item.status).join(" -> ")}`)
}

describe("transitionHeaderFit", () => {
  test("hides worktree then project and restores them as the row widens", () => {
    const states = [700, 600, 500, 480, 500, 600, 700].reduce<HeaderFitState[]>((list, row) => {
      list.push(settle(list.at(-1) ?? INITIAL_HEADER_FIT_STATE, row))
      return list
    }, [])
    expect(states.map(headerFitCollapse)).toEqual([0, 1, 2, 2, 2, 1, 0])
  })

  test("opening and closing Find reserves and releases its width", () => {
    const open = settle(INITIAL_HEADER_FIT_STATE, 680, { search: true })
    expect(open.status).toBe("project-hidden")
    expect(settle(open, 680)).toBe(INITIAL_HEADER_FIT_STATE)
  })

  test("skips the worktree step without a worktree", () => {
    expect(settle(INITIAL_HEADER_FIT_STATE, 550, { worktree: false }).status).toBe("project-hidden")
  })

  test("fits each candidate against the location cap when ancestors can shrink", () => {
    expect(settle(INITIAL_HEADER_FIT_STATE, 700, { ancestors: 100 }).status).toBe("worktree-hidden")
    expect(settle(INITIAL_HEADER_FIT_STATE, 700, { ancestors: 100, limit: 240 })).toBe(INITIAL_HEADER_FIT_STATE)
  })

  test("does not count the cap as space freed when the non-shrinking trigger overflows it", () => {
    const input = { worktree: false, ancestors: 100, limit: 100 }
    const hidden = settle(INITIAL_HEADER_FIT_STATE, 550, input)
    expect(hidden.status).toBe("project-hidden")
    expect(settle(hidden, 700, input)).toBe(hidden)
    expect(settle(hidden, 700, { ...input, limit: 140 })).toBe(INITIAL_HEADER_FIT_STATE)
  })

  test("returns the same state while the header keeps fitting the same way", () => {
    for (const row of [700, 600, 500, 480]) {
      const state = settle(INITIAL_HEADER_FIT_STATE, row)
      expect(transitionHeaderFit(state, measured(state, row))).toBe(state)
      expect(transitionHeaderFit(state, measured(state, row - 2))).toBe(state)
    }
  })
})

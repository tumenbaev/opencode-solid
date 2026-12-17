import { expect, test } from "bun:test"
import { screenParents, transitionBranch } from "./history-machine"

const parent = "/server/local/session/parent"
const child = "/server/local/session/child"
const draft = "/new-session?draftId=123"

test("secondary screens keep their source and draft promotion replaces the draft", () => {
  const settings = screenParents(draft, ["/"], "/settings", false)
  expect(settings).toEqual(["/", draft])
  expect(screenParents("/settings", settings, draft, false)).toEqual(["/"])
  expect(screenParents(draft, ["/"], parent, false)).toEqual(["/"])
  const nested = screenParents(parent, ["/"], child, true)
  expect(screenParents(child, nested, "/automations", false)).toEqual(["/", parent, child])
  expect(screenParents(child, nested, child, false)).toEqual(nested)
})

test("leaving a nested screen traverses once and pushes only the latest choice at Home", () => {
  const state = { opencodeParents: ["/"] }
  const first = transitionBranch({ status: "idle" }, { type: "switch", depth: 3, destination: { url: draft, state } })
  expect(first.effect).toEqual({ type: "go", delta: -3 })
  const destination = { url: parent, state }
  const next = transitionBranch(first.state, { type: "switch", depth: 3, destination })
  expect(next.effect).toBeUndefined()
  const home = { type: "pop", home: true } as const
  const arrived = transitionBranch(next.state, home)
  expect(arrived.effect).toEqual({ type: "push", destination })
  expect(transitionBranch(arrived.state, home).effect).toBeUndefined()

  for (const event of [{ type: "pop", home: false }, { type: "timeout" }, { type: "dispose" }] as const) {
    const cancelled = transitionBranch(next.state, event)
    expect(cancelled.effect).toEqual({ type: "clear" })
    expect(transitionBranch(cancelled.state, home).effect).toBeUndefined()
  }
})

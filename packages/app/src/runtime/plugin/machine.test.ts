import { expect, test } from "bun:test"
import {
  createStartupGateState,
  selectHostReady,
  selectServersReady,
  transitionStartupGate,
  type StartupGateEffect,
  type StartupGateEvent,
  type StartupGateState,
} from "./machine"

const app = { plugins: ["review", "terminal"], servers: true }
const settled: StartupGateEvent[] = [
  { type: "plugin.settled", id: "review" },
  { type: "plugin.settled", id: "terminal" },
]

/** Folds events through the machine from the initial state, collecting every effect in order. */
function replay(input: Parameters<typeof createStartupGateState>[0], events: readonly StartupGateEvent[]) {
  const initial = createStartupGateState(input)

  return events.reduce<{ state: StartupGateState; effects: StartupGateEffect[] }>(
    (current, event) => {
      const next = transitionStartupGate(current.state, event)

      return { state: next.state, effects: [...current.effects, ...next.effects] }
    },
    { state: initial.state, effects: [...initial.effects] },
  )
}

function view(state: StartupGateState) {
  return {
    status: state.status,
    host: selectHostReady(state),
    servers: selectServersReady(state),
  }
}

test("a built-in whose load or store read never settles stops holding the window when activation times out", () => {
  const replayed = replay({ ...app, servers: false }, [{ type: "plugin.settled", id: "review" }])
  expect(replayed.effects).toEqual([{ type: "timer.start", timer: "activation" }])

  expect(replayed.state).toMatchObject({ status: "activating", pending: ["terminal"] })

  const done = transitionStartupGate(replayed.state, { type: "timeout", timer: "activation" })

  expect(view(done.state)).toMatchObject({ status: "ready", host: true, servers: true })
})

test("the servers phase opens on its timeout when a source never reports", () => {
  const replayed = replay(app, [...settled, { type: "inventory.settled" }])

  expect(view(replayed.state)).toMatchObject({ status: "servers", host: true, servers: false })

  const done = transitionStartupGate(replayed.state, { type: "timeout", timer: "servers" })

  expect(view(done.state)).toMatchObject({ status: "ready", servers: true })
})

test("an inventory that settles before the servers phase is remembered", () => {
  const replayed = replay(app, [{ type: "inventory.settled" }, ...settled])

  expect(replayed.state).toMatchObject({ status: "servers", pending: "sources" })
  expect(transitionStartupGate(replayed.state, { type: "sources.settled" }).state.status).toBe("ready")
})

test("ready is terminal: late phase events and timers change nothing", () => {
  const ready = replay({ ...app, servers: false }, settled).state

  const late: StartupGateEvent[] = [
    { type: "plugin.settled", id: "review" },
    { type: "inventory.settled" },
    { type: "sources.settled" },
    { type: "timeout", timer: "activation" },
    { type: "timeout", timer: "servers" },
  ]

  late.forEach((event) => expect(transitionStartupGate(ready, event)).toEqual({ state: ready, effects: [] }))
  late.forEach((event) => expect(transitionStartupGate(ready, event).state).toBe(ready))
})

test("the host starts ready when nothing holds it", () => {
  expect(createStartupGateState({ plugins: [], servers: false })).toEqual({
    state: { status: "ready" },
    effects: [{ type: "timer.stop" }],
  })
})

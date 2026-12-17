/** The contributed servers' stored inventory before the servers phase: not awaited, still loading, or settled. */
export type Inventory = "none" | "loading" | "settled"

export type StartupGateState =
  | {
      readonly status: "activating"
      readonly pending: readonly string[]
      readonly inventory: Inventory
    }
  | {
      readonly status: "servers"
      readonly pending: "both" | "inventory" | "sources"
    }
  | { readonly status: "ready" }

export type StartupGateTimer = "activation" | "servers"

export type StartupGateEvent =
  | { readonly type: "plugin.settled"; readonly id: string }
  | { readonly type: "inventory.settled" }
  | { readonly type: "sources.settled" }
  | { readonly type: "timeout"; readonly timer: StartupGateTimer }

export type StartupGateEffect =
  /** Replaces the running timer. */
  { readonly type: "timer.start"; readonly timer: StartupGateTimer } | { readonly type: "timer.stop" }

export type StartupGateTransition = {
  readonly state: StartupGateState
  readonly effects: readonly StartupGateEffect[]
}

export function createStartupGateState(input: {
  readonly plugins: readonly string[]
  readonly servers: boolean
}): StartupGateTransition {
  const inventory = input.servers ? "loading" : "none"
  if (!input.plugins.length) return activated(inventory)

  return step({ status: "activating", pending: input.plugins, inventory }, [
    { type: "timer.start", timer: "activation" },
  ])
}

export function transitionStartupGate(state: StartupGateState, event: StartupGateEvent): StartupGateTransition {
  if (state.status === "activating") return activating(state, event)

  if (state.status === "servers") return servers(state, event)

  return step(state)
}

/** The app interface renders: every plugin startup waited for settled, or its time ran out. */
export function selectHostReady(state: StartupGateState) {
  return state.status === "servers" || state.status === "ready"
}

/** The contributed servers' inventory loaded and every source reported, or their time ran out. */
export function selectServersReady(state: StartupGateState) {
  return state.status === "ready"
}

function activating(
  state: Extract<StartupGateState, { status: "activating" }>,
  event: StartupGateEvent,
): StartupGateTransition {
  if (event.type === "plugin.settled") {
    if (!state.pending.includes(event.id)) return step(state)

    const pending = state.pending.filter((id) => id !== event.id)

    if (pending.length > 0) return step({ ...state, pending })

    return activated(state.inventory)
  }

  // A plugin whose load or store read never settles keeps loading, but no longer holds the window.
  if (event.type === "timeout" && event.timer === "activation") return activated(state.inventory)

  if (event.type === "inventory.settled" && state.inventory === "loading")
    return step({ ...state, inventory: "settled" })

  return step(state)
}

function servers(state: Extract<StartupGateState, { status: "servers" }>, event: StartupGateEvent) {
  if (event.type === "timeout" && event.timer === "servers") return ready()

  if (event.type === "inventory.settled") {
    if (state.pending === "both") return step({ ...state, pending: "sources" })

    if (state.pending === "inventory") return ready()
  }

  if (event.type === "sources.settled") {
    if (state.pending === "both") return step({ ...state, pending: "inventory" })

    if (state.pending === "sources") return ready()
  }

  return step(state)
}

function activated(inventory: Inventory) {
  if (inventory === "none") return ready()

  return step({ status: "servers", pending: inventory === "settled" ? "sources" : "both" }, [
    { type: "timer.start", timer: "servers" },
  ])
}

function ready() {
  return step({ status: "ready" }, [{ type: "timer.stop" }])
}

function step(state: StartupGateState, effects: readonly StartupGateEffect[] = []): StartupGateTransition {
  return { state, effects }
}

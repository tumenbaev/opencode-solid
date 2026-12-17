import { createSignal, onCleanup, untrack } from "solid-js"
import {
  createStartupGateState,
  transitionStartupGate,
  type StartupGateEffect,
  type StartupGateEvent,
  type StartupGateTimer,
} from "./machine"

const timeouts: Record<StartupGateTimer, number> = { activation: 10_000, servers: 20_000 }

export function createStartupGate(input: {
  /** The plugins activation waits for. */
  readonly plugins: readonly string[]
  /** Startup also waits for the contributed servers. */
  readonly servers: boolean
}) {
  const initial = createStartupGateState(input)
  const [state, setState] = createSignal(initial.state)
  // Replies and timers that land after the owner is gone change nothing.
  const lifetime = { disposed: false }
  // The running phase timer; there is at most one.
  const timers = new Set<ReturnType<typeof setTimeout>>()
  // Events a transition's own state change raises (a plugin settling as the gate opens) wait behind its effects.
  const queue: StartupGateEvent[] = []

  const drain = () => {
    const event = queue[0]

    if (!event) return

    const next = transitionStartupGate(untrack(state), event)

    setState(next.state)
    next.effects.forEach(run)
    queue.shift()
    drain()
  }

  const dispatch = (event: StartupGateEvent) => {
    if (lifetime.disposed) return

    queue.push(event)

    if (queue.length === 1) drain()
  }

  const run = (effect: StartupGateEffect) => {
    stopTimers()

    if (effect.type === "timer.start")
      timers.add(setTimeout(() => dispatch({ type: "timeout", timer: effect.timer }), timeouts[effect.timer]))
  }

  const stopTimers = () => {
    timers.forEach(clearTimeout)
    timers.clear()
  }

  onCleanup(() => {
    lifetime.disposed = true
    stopTimers()
    queue.length = 0
  })

  initial.effects.forEach(run)

  return { state, dispatch }
}

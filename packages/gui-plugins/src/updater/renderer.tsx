import { onCleanup } from "solid-js"
import { createKeyed, type SetupContext, type Plugin } from "@opencode/plugin/gui"
import { webUpdates } from "./web"
import {
  initWhatsNew,
  transitionWhatsNew,
  whatsNewLoading,
  type WhatsNewContent,
  type WhatsNewEffect,
  type WhatsNewEvent,
} from "./whats-new-machine"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  whatsNew(ctx)

  webUpdates(ctx)
}

/**
 * What's New after an update, on every platform: the release highlights since the version last seen. The first run
 * and a disabled What's New only remember the version.
 */
function whatsNew(ctx: SetupContext<typeof definition>) {
  const seen = ctx.stores.seen
  const controller = new AbortController()

  const start = initWhatsNew({
    version: ctx.app.version,
    previousVersion: seen.value.version,
    enabled: ctx.stores.releaseNotes.value.enabled,
  })

  let whatsNewState = start.state
  let timer: ReturnType<typeof setTimeout> | undefined

  const dispatch = (event: WhatsNewEvent) => {
    const next = transitionWhatsNew(whatsNewState, event)

    whatsNewState = next.state
    next.effects.forEach(run)
  }

  const run = (effect: WhatsNewEffect) => {
    if (effect.type === "mark-seen")
      return seen.update((draft) => {
        draft.version = effect.version
      })

    if (effect.type === "abort-load") {
      clearTimeout(timer)
      controller.abort()

      return
    }

    if (effect.type === "open") return void open(effect.content)

    timer = setTimeout(() => dispatch({ type: "load.timed-out" }), effect.timeoutMs)
    void load(effect).then(
      (content) => dispatch({ type: "loaded", content }),
      () => dispatch({ type: "load.failed" }),
    )
  }

  const load = async (effect: Extract<WhatsNewEffect, { type: "load" }>): Promise<WhatsNewContent | undefined> => {
    const { loadWhatsNewHighlights } = await import("./whats-new")

    const highlights = await loadWhatsNewHighlights({
      previous: effect.previousVersion,
      current: effect.version,
      signal: controller.signal,
    })

    return { highlights }
  }

  // The chunk loaded with the notes, so this resolves at once.
  const open = async (content: WhatsNewContent) => {
    const { openWhatsNew } = await import("./whats-new")

    if (!ctx.signal.aborted) openWhatsNew(ctx, content.highlights)
  }

  start.effects.forEach(run)

  if (!whatsNewLoading(whatsNewState)) return

  // Turning release notes off in Settings while the notes load means they never open.
  createKeyed(
    () => !ctx.stores.releaseNotes.value.enabled,
    () => dispatch({ type: "disabled" }),
  )
  onCleanup(() => dispatch({ type: "disposed" }))
}

export default setup

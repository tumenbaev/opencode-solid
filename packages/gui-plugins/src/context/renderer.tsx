import { lazy, onCleanup, Show, Suspense } from "solid-js"
import { usePanel, type Plugin } from "@opencode/plugin/gui"
import { BuiltinPanel, BuiltinSlot, contextUsage, onIdle, type BuiltinPanelTab } from "@opencode/plugin/gui/builtin"
import { Button } from "@opencode/ui/button"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const SessionContextTab = lazy(() => import("./tab"))
  // Compile the tab while the app idles, so the first open renders at once.
  onCleanup(onIdle(() => void SessionContextTab.preload()))

  // One tab object for every session, so neither strip updates nor a session switch remount its trigger.
  const tab: BuiltinPanelTab = {
    id: "main",
    get title() {
      return ctx.t("tab.title")
    },
    draggable: false,
    first: true,
    fallback: true,
  }

  ctx.add(BuiltinSlot, {
    at: "session.composer.controls",
    render: (input) => {
      const subagent = input.placement === "subagent"
      const key = `${ctx.id}:main`

      return (
        <Show when={contextUsage(input.session)}>
          {(tokens) => (
            <Button
              type="button"
              variant={subagent ? "ghost-faint" : "ghost-muted"}
              size={subagent ? "small" : "normal"}
              flush={subagent ? "start" : undefined}
              class="shrink-0 ![font-weight:440]"
              classList={{ "text-[12px] [--button-v2-inset:6px]": subagent }}
              aria-label={ctx.t("usage.toggle")}
              aria-description={tokens()}
              aria-expanded={ctx.layout.state(key, input.session) === "visible"}
              onClick={() => ctx.layout.toggle(key, input.session)}
            >
              <bdi dir="ltr" class="font-sans">
                {tokens()}
              </bdi>
            </Button>
          )}
        </Show>
      )
    },
  })

  ctx.add(
    BuiltinPanel,
    (): BuiltinPanel => ({
      id: "main",
      region: "side",
      // Stored before plugins as "context".
      legacy: { context: "main" },
      mobile: { title: ctx.t("mobile.title"), order: 40, kind: "menu", icon: "status" },
      list: (input) => (input.open.includes("main") ? [tab] : []),
      closed: () => ({ icon: "status" }),
      render: (props) => {
        const panel = usePanel()

        return (
          <Show
            when={panel.placement() !== "mobile"}
            fallback={
              <Suspense>
                <SessionContextTab session={props.session} />
              </Suspense>
            }
          >
            <div class="relative pt-2 flex-1 min-h-0 overflow-hidden">
              <Suspense>
                <SessionContextTab session={props.session} />
              </Suspense>
            </div>
          </Show>
        )
      },
    }),
  )
}

export default setup

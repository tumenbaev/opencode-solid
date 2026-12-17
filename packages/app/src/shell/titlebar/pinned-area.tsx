import { createEffect, createMemo, Show, startTransition, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Key } from "@solid-primitives/keyed"
import type { SessionInfo } from "@opencode/client/promise"
import { createSimpleContext } from "@opencode/ui/context"
import { Menu } from "@opencode/ui/menu"
import { useLanguage } from "@/runtime/i18n/language"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"
import { createSessionExporter } from "@/session/commands/export-session"
import { useSessionTitleRegenerator } from "@/session/commands/regenerate-title"
import { SessionCopyMenu } from "@/session/session-copy-menu"
import { SessionReadMenuItem } from "@/session/session-read-menu-item"
import { useSessionTabAvatarState } from "@/shell/layout/project-avatar-state"
import { tabHref, tabKey, useTabs, type Tab } from "@/shell/tabs/tabs"
import {
  EMPTY_PINS,
  isPinned,
  pin,
  pinKey,
  pinnedRefs,
  PinsStateSchema,
  prunePins,
  unpin,
  type PinRef,
  type PinsState,
} from "@/shell/tabs/pins"
import type { GroupColor } from "@/shell/navigation/model"
import { TabNavItem } from "./tab-nav"
import { syncInactiveSession } from "./tab-strip"
import "./tab-groups.css"
import "./pinned-area.css"

type Orientation = "horizontal" | "vertical"

/** Pinned sessions shared by the navigation layouts. */
export const { use: usePins, provider: PinsProvider } = createSimpleContext({
  name: "Pins",
  gate: false,
  init: (props: { currentTab: () => Tab | undefined }) => {
    const global = useGlobal()
    const servers = useServers()
    const tabs = useTabs()

    const [state, setState, , ready] = persisted(
      { ...Persist.global("navigation.pins"), sync: true },
      PinsStateSchema,
      EMPTY_PINS,
    )

    const [local, setLocal] = createStore<{ unread: Record<string, boolean> }>({ unread: {} })

    const apply = (next: (current: PinsState) => PinsState) => {
      const current: PinsState = { items: state.items, collapsed: state.collapsed }
      const result = next(current)

      if (result !== current) setState(result)
    }

    const refOf = (tab: Tab | undefined): PinRef | undefined =>
      tab?.type === "session" ? { server: tab.server, sessionId: tab.sessionId } : undefined

    const ctxOf = (ref: PinRef) => global.serverCtx(ServerConnection.Key.make(ref.server))

    const isVisibleRef = (ref: PinRef) => !servers.isHidden(ServerConnection.Key.make(ref.server))

    const visibleItems = createMemo(() => pinnedRefs(state).filter(isVisibleRef))

    // The server context each pin's one load ran against, so a replaced context loads it again.
    const loads = new Map<string, ServerCtx>()

    // Pins outside the loaded sessions load one at a time; a pin whose session is gone is dropped.
    createEffect(() => {
      if (!ready()) return
      const missing = (ref: PinRef) => !!ctxOf(ref)?.data.session.missing(ref.sessionId)

      apply((current) => prunePins(current, missing))
      visibleItems().forEach((ref) => {
        const ctx = ctxOf(ref)
        const key = pinKey(ref)

        if (!ctx || ctx.sdk.connection.status() !== "connected") return

        if (ctx.data.session.get(ref.sessionId) || loads.get(key) === ctx) return
        loads.set(key, ctx)
        void ctx.data.session.sync(ref.sessionId).catch(() => {
          if (loads.get(key) === ctx) loads.delete(key)
        })
      })
    })

    const session = (ref: PinRef): SessionInfo | undefined => ctxOf(ref)?.data.session.get(ref.sessionId)

    const current = createMemo(() => refOf(props.currentTab()))

    const isCurrent = (ref: PinRef) => {
      const tab = current()

      return !!tab && tab.server === ref.server && tab.sessionId === ref.sessionId
    }

    const keyOf = (ref: PinRef) =>
      tabKey({ type: "session", server: ServerConnection.Key.make(ref.server), sessionId: ref.sessionId })

    const keys = createMemo(() => visibleItems().map(keyOf))

    const open = (ref: PinRef) => {
      const ctx = ctxOf(ref)
      const info = session(ref)

      void startTransition(() => {
        tabs.select(tabs.addSessionTab({ server: ServerConnection.Key.make(ref.server), sessionId: ref.sessionId }))

        if (ctx && info) ctx.projects.touch(ctx.projects.forSession(info)?.worktree ?? info.location.directory)
      })
    }

    return {
      ready,
      state,
      visibleItems,
      session,
      isCurrent,
      keyOf,
      keys,
      open,
      openKey: (key: string) => {
        const ref = pinnedRefs(state).find((item) => keyOf(item) === key)

        if (ref) open(ref)
      },
      /** Whether an open tab is shown in the pinned area instead of among the unpinned tabs. */
      holds: (tab: Tab) => {
        const ref = refOf(tab)

        return !!ref && isPinned(state, ref)
      },
      pinned: (ref: PinRef) => isPinned(state, ref),
      unread: (key: string) => !!local.unread[key],
      setUnread: (key: string, value: boolean) => setLocal("unread", key, value),
      importPins: (next: PinsState) => setState(next),
      pin: (ref: PinRef) => apply((value) => pin(value, ref)),
      unpin: (ref: PinRef) => apply((value) => unpin(value, ref)),
      /** Unpins the session and closes its tab, if one is open. */
      close: (ref: PinRef) => {
        apply((value) => unpin(value, ref))
        const index = tabs.store.findIndex((tab) => tabKey(tab) === keyOf(ref))

        if (index !== -1) tabs.closeTab(index)
      },
    }
  },
})

/** Side tabs label pins and separate them from the other tabs. Top tabs use two short dividers. */
export function PinnedArea(props: { orientation: Orientation; onNavigate?: () => void }) {
  const pins = usePins()
  const tabs = useTabs()
  const language = useLanguage()

  return (
    <div
      data-component="pinned-area"
      data-orientation={props.orientation}
      class="flex shrink-0"
      classList={{
        // The titlebar row drags the window; like the tab strip, the pinned area has to opt out to take clicks.
        "flex-row items-center gap-1 [app-region:no-drag]": props.orientation === "horizontal",
        "w-full flex-col gap-[3px]": props.orientation === "vertical",
      }}
    >
      <Show
        when={props.orientation === "vertical"}
        fallback={<div role="separator" aria-hidden="true" class="mx-1 h-4 w-px shrink-0 bg-v2-border-border-muted" />}
      >
        <SectionLabel label={language.t("sidebar.recent.pinned")} />
      </Show>
      <Key each={pins.visibleItems()} by={pinKey}>
        {(item) => <PinnedSession pin={item()} orientation={props.orientation} onNavigate={props.onNavigate} />}
      </Key>
      <Show
        when={props.orientation === "horizontal"}
        fallback={
          <Show when={tabs.visible.some((tab) => !pins.holds(tab))}>
            <div role="separator" aria-hidden="true" class="mx-2 my-3 h-px shrink-0 bg-v2-border-border-muted" />
          </Show>
        }
      >
        <div role="separator" aria-hidden="true" class="mx-1 h-4 w-px shrink-0 bg-v2-border-border-muted" />
      </Show>
    </div>
  )
}

function SectionLabel(props: { label: string }) {
  return (
    <div class="flex h-6 shrink-0 items-center px-2 text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-muted">
      <span class="min-w-0 truncate">{props.label}</span>
    </div>
  )
}

/** A group's marker everywhere it shows: a small square of its color, styled like a project avatar. */
export function GroupSquare(props: { color: GroupColor }) {
  return <span data-slot="pinned-group-rect" data-group-color={props.color} aria-hidden="true" />
}

export function PinnedSession(props: { pin: PinRef; orientation: Orientation; onNavigate?: () => void }) {
  const pins = usePins()
  const language = useLanguage()
  const server = () => ServerConnection.Key.make(props.pin.server)
  const key = () => pins.keyOf(props.pin)
  const session = () => pins.session(props.pin)
  const global = useGlobal()

  const status = useSessionTabAvatarState(
    server,
    () => props.pin.sessionId,
    () => true,
    session,
  )

  const muted = () => global.sessionPreferences.muted(props.pin.server, props.pin.sessionId)
  const unread = createMemo(() => status.unread() && !status.loading() && !muted())

  createEffect(() => pins.setUnread(key(), unread()))

  // A permission asked before this window connected only shows once loaded, as for an unselected tab.
  createEffect(() => {
    const ctx = global.serverCtx(server())

    if (!ctx || pins.isCurrent(props.pin) || !status.loading() || ctx.sdk.connection.status() !== "connected") return
    syncInactiveSession(ctx, props.pin.sessionId)
  })

  const shortcut = () => {
    const index = pins.keys().indexOf(key())

    return index !== -1 && index < 9 ? index + 1 : undefined
  }

  const exporter = createSessionExporter()

  const titleRegenerator = useSessionTitleRegenerator()

  const exportTarget = () => ({ server: server(), sessionID: props.pin.sessionId })

  const menu = (rename: () => void): JSX.Element => (
    <>
      <Menu.Item disabled={titleRegenerator.regenerating(exportTarget())} onSelect={rename}>
        {language.t("common.rename")}
      </Menu.Item>
      <Menu.Item
        disabled={!session() || !!session()?.parentID || titleRegenerator.regenerating(exportTarget())}
        onSelect={() => titleRegenerator.regenerate({ ...exportTarget(), previousTitle: session()?.title })}
      >
        {language.t("common.regenerateTitle")}
      </Menu.Item>
      <PinMenuItems pin={props.pin} />
      <SessionReadMenuItem server={server()} session={session()} />
      <Menu.Separator />
      <SessionCopyMenu server={server()} session={session()} />
      <Menu.Item
        disabled={!session() || exporter.exporting(exportTarget())}
        onSelect={() => exporter.export(exportTarget())}
      >
        {language.t("common.export")}…
      </Menu.Item>
      <Menu.Separator />
      <Menu.Item onSelect={() => pins.close(props.pin)}>{language.t("common.closeTab")}</Menu.Item>
    </>
  )

  return (
    <div
      data-titlebar-tab-slot
      data-pinned-slot
      data-orientation={props.orientation}
      data-active={pins.isCurrent(props.pin)}
      class="relative flex shrink-0"
      classList={{ "w-7": props.orientation === "horizontal", "w-full": props.orientation === "vertical" }}
    >
      <TabNavItem
        href={tabHref({ type: "session", server: server(), sessionId: props.pin.sessionId })}
        server={server()}
        session={session()}
        preparing={false}
        muted={muted()}
        unread={unread()}
        attention={status.attention()}
        loading={status.loading()}
        shortcut={shortcut()}
        onNavigate={() => {
          pins.open(props.pin)
          props.onNavigate?.()
        }}
        onMiddleClick={() => pins.close(props.pin)}
        active={pins.isCurrent(props.pin)}
        orientation={props.orientation}
        menu={menu}
        selection={{
          key: `pinned:${key()}`,
          pin: {
            pinned: () => true,
            pin: () => {},
            unpin: () => pins.unpin(props.pin),
          },
          canMute: true,
        }}
      />
    </div>
  )
}

/** Pin or unpin a session. */
export function PinMenuItems(props: { pin: PinRef }) {
  const pins = usePins()
  const language = useLanguage()

  return (
    <Menu.Item onSelect={() => (pins.pinned(props.pin) ? pins.unpin(props.pin) : pins.pin(props.pin))}>
      {language.t(pins.pinned(props.pin) ? "sidebar.recent.unpin" : "sidebar.recent.pin")}
    </Menu.Item>
  )
}

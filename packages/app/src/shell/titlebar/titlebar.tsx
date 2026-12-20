import { createEffect, createMemo, on, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { useLocation, useNavigate } from "@solidjs/router"
import { uuid } from "@opencode/util/uuid"
import { Icon } from "@opencode/ui/icon"
import { Logo } from "@opencode/ui/logo"
import { useDialog } from "@opencode/ui/context/dialog"

import { useLayout } from "@/shell/state/layout"
import { usePlatform } from "@/runtime/platform/platform"
import { useCommand } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import { WindowsAppMenu } from "./windows-menu"
import { createTitlebarHistory } from "./history"
import { macTrafficLightsTopClearance, macVerticalTrafficLights, SidebarToggle } from "@/shell/sidebar-toggle"
import { createSidebarMultiSelectEnabled, SidebarSelectionBar, SidebarSelectionProvider } from "./sidebar-selection"
import { NavigationSessions } from "@/shell/navigation/sidebar"
import { useNavigation } from "@/shell/navigation/provider"
import { reserveToastSpace } from "@/shell/notifications/toast"
import { MobileNavigationFooter, SidebarSettingsRow, createNavigationDrawer } from "@/shell/navigation/controls"
import { makeEventListener } from "@solid-primitives/event-listener"
import { readSessionTabsRemovedDetail, SESSION_TABS_REMOVED_EVENT } from "@/shell/titlebar/session-events"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { tabKey, useTabs } from "@/shell/tabs/tabs"
import type { ComposerState } from "@/composer/persistence"
import "./titlebar.css"
import { MobileDrawer, MobileDrawerContent, MobileDrawerLabel, MobileDrawerTrigger } from "@/shell/mobile-drawer"
import { sessionTabTitle } from "./tab-title"
import { SessionTabAvatarView } from "@/shell/layout/session-tab-avatar"
import { useSessionTabAvatarState } from "@/shell/layout/project-avatar-state"
import { ActivityRing } from "@opencode/ui/activity-ring"
import { SidebarAction } from "./sidebar-action"
import { useSettingsCommand } from "@/settings/command"
import { TitlebarItems, useTitlebarItems } from "@/runtime/plugin/titlebar-items"
import { MobileSessionStop } from "./mobile-session-stop"

export const newTabCommand = { id: "tab.new", keybind: "mod+t,mod+n" }

/** Search projects: a draft searches in place; everywhere else it opens a new draft with the project picker open. */
export const projectSearchCommand = { id: "project.select", keybind: "mod+shift+o" }

export const goBackCommand = { id: "common.goBack", keybind: "mod+[" }

export const goForwardCommand = { id: "common.goForward", keybind: "mod+]" }

const titlebarHeight = 36

const windowsTitlebarHeight = 44 // Includes the content inset; matches the native Windows overlay.

const minTitlebarZoom = 0.25

const windowsControlsBaseWidth = 138 // 3 native Windows caption buttons at 46px each.

const macTrafficLightsBaseWidth = 74

export function Titlebar(props: { sidebarMount?: HTMLElement }) {
  const platform = usePlatform()
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()
  const sidebarMultiSelect = createSidebarMultiSelectEnabled()

  const openSettings = useSettingsCommand()
  const navigate = useNavigate()
  const location = useLocation()
  const { navigation, route } = useNavigation()
  const { mobile } = navigation
  const mobileTop = createMemo(() => platform.platform === "web" && mobile())

  const mac = createMemo(() => platform.platform === "desktop" && platform.os === "macos")
  const windows = createMemo(() => platform.platform === "desktop" && platform.os === "windows")
  const linux = createMemo(() => platform.platform === "desktop" && platform.os === "linux")
  const macTrafficLights = createMemo(() => mac() && !platform.windowFullscreen?.())
  const zoom = () => platform.webviewZoom?.() ?? 1
  const titlebarZoom = () => (windows() ? Math.max(zoom(), minTitlebarZoom) : zoom())

  const minHeight = () => {
    if (mac()) return `${titlebarHeight / zoom()}px`

    if (windows()) return `env(titlebar-area-height, ${windowsTitlebarHeight / Math.min(titlebarZoom(), 1)}px)`

    return undefined
  }

  const windowsControlsWidth = () => `${windowsControlsBaseWidth / Math.max(titlebarZoom(), 1)}px`

  let titlebarRow!: HTMLDivElement

  // Native buttons stay 14pt tall while the renderer scales. The tabs center in the row's padded content box.
  createEffect(() => {
    if (!mac()) return

    const scale = zoom()

    if (!mobile()) {
      void platform.setTrafficLightsPosition?.(macVerticalTrafficLights(scale))

      return
    }

    const frame = requestAnimationFrame(() => {
      const bounds = titlebarRow.getBoundingClientRect()

      const style = getComputedStyle(titlebarRow)

      void platform.setTrafficLightsPosition?.({
        x: 14,
        y:
          (bounds.top + (bounds.height + parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / 2) * scale -
          7,
      })
    })

    onCleanup(() => cancelAnimationFrame(frame))
  })

  const history = createTitlebarHistory()
  const path = () => `${location.pathname}${location.search}${location.hash}`

  const titlebarItems = useTitlebarItems()
  const hideTitlebar = () => !mobile() && !windows()
  const actionInSidebarHeader = () => !windows() && !macTrafficLights() && !linux()

  command.register(() => [
    {
      ...goBackCommand,
      title: language.t("common.goBack"),
      category: language.t("command.category.view"),
      onSelect: history.back,
    },
    {
      ...goForwardCommand,
      title: language.t("common.goForward"),
      category: language.t("command.category.view"),
      onSelect: history.forward,
    },
  ])

  // The desktop router keeps its history in memory, so the mouse's Back and Forward buttons do nothing on their own.
  // The web app's browser already traverses its real history for them.
  if (platform.platform === "desktop")
    makeEventListener(window, "mouseup", (event) => {
      if (event.button !== 3 && event.button !== 4) return
      event.preventDefault()

      if (event.button === 3) return history.back()
      history.forward()
    })

  const layout = useLayout()
  const global = useGlobal()
  const servers = useServers()

  const tabs = useTabs()
  const { preparing, session, currentTab } = route
  const showDrawer = () => navigation.surface() === "drawer"
  const mobileHome = () => navigation.surface() === "home"
  const allSessions = () => layout.route().type === "home" && !mobileHome()

  // A child can share its parent's tab. Only use the composer registered for the actual route.
  const mobileStop = createMemo(() => {
    if (!mobile() || !session()) return
    const route = layout.route()

    if (route.type === "session") return command.scoped("prompt.stop", tabKey(route))
  })

  makeEventListener(window, SESSION_TABS_REMOVED_EVENT, (event) => {
    const detail = readSessionTabsRemovedDetail(event)

    if (!detail) return
    layout.regions.remove(detail.server, detail.sessionIDs)
    tabs.removeSessions(detail)
  })

  /** Opens draft `draftID` for the current context. Returns false when there is nothing to open it in. */
  const openDraft = (draftID: string) => {
    const route = layout.route()

    switch (route.type) {
      case "session": {
        const pending = tabs.pendingSession(route.server, route.sessionId)

        if (pending) {
          const model = tabs.stateValue<ComposerState>(pending.draft, "prompt")?.model.current()
          void tabs.newDraft({ server: route.server, directory: pending.draft.directory, draftID }, "", model)

          return true
        }

        const activeSession = session()

        if (!activeSession) return false

        const sessionTab = {
          type: "session" as const,
          server: route.server,
          sessionId: activeSession.id,
        }

        const model = tabs.stateValue<ComposerState>(sessionTab, "prompt")?.model.current()
        void tabs.newDraft(
          { server: sessionTab.server, directory: activeSession.location.directory, draftID },
          "",
          model,
        )

        return true
      }

      case "draft": {
        const activeTab = currentTab()

        if (activeTab?.type !== "draft") return false

        const model = tabs.stateValue<ComposerState>(activeTab, "prompt")?.model.current()
        void tabs.newDraft({ server: activeTab.server, directory: activeTab.directory, draftID }, "", model)

        return true
      }

      case "automations":
      case "settings":
      case "connect":
      case "components":
      case "home": {
        const selection = layout.home.selection()

        const conn =
          servers.visible.find((item) => ServerConnection.key(item) === selection.server) ?? servers.visible[0]

        const projects = conn ? global.serverCtx(ServerConnection.key(conn))?.projects : undefined

        const project =
          projects?.list().find((item) => item.worktree === selection.directory) ??
          projects?.last() ??
          projects?.list()[0]

        if (conn && project) {
          void tabs.newDraft({ server: ServerConnection.key(conn), directory: project.worktree, draftID }, "")

          return true
        }

        return false
      }
    }
  }

  const openNewSession = () => {
    if (!openDraft(uuid()) && !allSessions()) navigate(mobile() ? "/sessions" : "/")
  }

  const toggleHome = () => {
    if (mobile()) return navigate(allSessions() ? "/" : "/sessions")
    tabs.toggleHome({ home: allSessions(), current: currentTab() })
  }

  const homeLabel = () => language.t("navigation.allSessions")

  const toggleAutomations = () =>
    tabs.toggleAutomations({ automations: layout.route().type === "automations", current: currentTab() })

  const sidebarActions = () => (
    <>
      <SidebarAction
        action="vertical-tabs-home"
        icon="sessions-stack"
        label={homeLabel()}
        keybind={command.keybindParts("home.toggle")}
        pressed={allSessions()}
        onClick={toggleHome}
      />
      <SidebarAction
        action="vertical-tabs-automations"
        icon="clock"
        label={language.t("automations.title")}
        keybind={command.keybindParts("automations.open")}
        pressed={layout.route().type === "automations"}
        onClick={toggleAutomations}
      />
      <SidebarSettingsRow current={layout.route().type === "settings"} onSettings={openSettings} />
    </>
  )

  command.register("titlebar-home", () => [
    {
      id: "home.toggle",
      title: homeLabel(),
      category: language.t("command.category.view"),
      keybind: windows() ? "alt+home" : "mod+b",
      hidden: true,
      onSelect: toggleHome,
    },
    {
      id: "automations.open",
      title: language.t("automations.title"),
      category: language.t("command.category.view"),
      onSelect: toggleAutomations,
    },
    {
      id: "sessions.search",
      title: language.t("command.session.search"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+f",
      // Unlike All sessions' inline filter, quick search spans all servers, including archived matches.
      onSelect: async () => {
        const { DialogSessionSearch } = await import("@/shell/commands/session-search")
        void dialog.show(() => <DialogSessionSearch />)
      },
    },
  ])

  const drawer = createNavigationDrawer(openSettings)
  let drawerList: HTMLDivElement | undefined
  command.register("sessions", () =>
    [
      showDrawer() && {
        id: "session.openDrawer",
        category: "session",
        title: "",
        hidden: true,
        onSelect: () => drawer.dispatch({ type: "drawer.changed", open: true }),
      },
      {
        ...newTabCommand,
        category: "tab",
        title: language.t("command.session.new"),
        hidden: true,
        onSelect: openNewSession,
      },
    ].filter((v) => !!v),
  )

  // A draft registers this command under the same key and shadows it while mounted, searching projects in place.
  // Sharing the key, not checking the route, keeps exactly one owner while the router commits a transition.
  command.register(projectSearchCommand.id, () => [
    {
      ...projectSearchCommand,
      title: language.t("session.new.project.search"),
      category: language.t("command.category.project"),
      onSelect: () => {
        const draftID = uuid()

        if (openDraft(draftID)) layout.draft.projectSearch.request(draftID)
      },
    },
  ])

  const closeMobileTabs = () => drawer.dispatch({ type: "close" })

  // Sessions can be selected without a tab. The drawer trigger still follows the actual route.
  const mobileTarget = createMemo(() => {
    const route = layout.route()
    return route.type === "session" ? route : currentTab()
  })
  const currentStatus = useSessionTabAvatarState(
    () => mobileTarget()?.server,
    () => session()?.id ?? "",
    () => true,
  )

  const currentProject = createMemo(() => {
    const tab = mobileTarget()
    const value = session()

    if (!tab || !value) return

    return global.serverCtx(tab.server)?.projects.forSession(value)
  })

  const currentTitle = () => {
    const tab = mobileTarget()

    if (!tab) {
      if (allSessions()) return homeLabel()
      if (layout.route().type === "automations") return language.t("automations.title")
      if (layout.route().type === "settings") return language.t("sidebar.settings")
      return language.t("sidebar.sessions")
    }

    if (tab.type === "draft") return language.t("session.tab.session")
    const value = session()

    return sessionTabTitle(value ? value.title : tabs.info[tabKey(tab)]?.title, language.t("session.tab.session"))
  }

  createEffect(on(path, () => drawer.dispatch({ type: "route.changed" }), { defer: true }))
  createEffect(on(mobile, (value) => drawer.dispatch({ type: "viewport.changed", mobile: value }), { defer: true }))

  return (
    <header
      ref={(element) => reserveToastSpace(element, "titlebar")}
      data-slot="titlebar-v2"
      data-focus-scope
      hidden={hideTitlebar()}
      classList={{
        "shrink-0 flex flex-row h-9 bg-v2-background-bg-deep overflow-visible": true,
        // iOS Home Screen apps can extend an opaque sticky header's color behind the status bar instead of blurring it.
        // Keep the lower edge of Stop's touch target above the panel's top gutter.
        "sticky top-0 z-1": mobileTop(),
        relative: !mobileTop(),
      }}
      style={{
        height:
          platform.platform === "web"
            ? mobileTop()
              ? "calc(32px + env(safe-area-inset-top, 0px))"
              : "calc(28px + max(8px, env(safe-area-inset-top, 0px)))"
            : undefined,
        "padding-top": "env(safe-area-inset-top, 0px)",
        "padding-bottom": "0px",
        "min-height": minHeight(),
        // Keep native macOS traffic lights clear even when the desktop window is narrow.
        "padding-left": macTrafficLights() ? `${macTrafficLightsBaseWidth / zoom()}px` : 0,
        width: windows() ? `env(titlebar-area-width, calc(100vw - ${windowsControlsWidth()}))` : undefined,
        "max-width": windows() ? `env(titlebar-area-width, calc(100vw - ${windowsControlsWidth()}))` : undefined,
        // Native Windows caption controls remain on the physical right in both writing directions.
        "margin-right": windows() ? "auto" : undefined,
      }}
      data-tauri-drag-region
    >
      <NavigationRow />
    </header>
  )

  function NavigationRow() {
    return (
      <div
        ref={titlebarRow}
        class="h-full min-w-0 flex-1 flex flex-row items-center gap-1.5 px-2 md:pe-3"
        classList={{
          "overflow-hidden": !mobileStop(),
          "pt-[max(0px,calc(8px-env(safe-area-inset-top,0px)))]": !windows() && !mobileTop(),
          "pl-2.5": macTrafficLights(),
          // The menu glyph sits 2px further into its slot than the sidebar icons sit into their rows.
          "ps-[calc(var(--sidebar-inset-start)-2px)]": windows() && !mobile(),
          "ps-3.5": windows() && mobile(),
        }}
      >
        <Show when={windows() || (linux() && mobile())}>
          <WindowsAppMenu command={command} platform={platform} />
        </Show>
        <Show when={windows() && !mobile()}>
          <SidebarToggle />
        </Show>
        <Show when={mobileHome()}>
          <h1 class="min-w-0 flex-1 px-2" aria-label={language.t("sidebar.sessions")}>
            <Logo class="w-[156px] max-w-full opacity-40 [--icon-strong-base:var(--icon-base)]" />
          </h1>
        </Show>
        <Show when={showDrawer()}>
          <MobileDrawer
            open={drawer.open()}
            initialFocus={() => drawerList}
            closeOnOutsideFocus={false}
            onOutsidePointer={(event) => {
              // Row and group menus are portalled outside the drawer.
              if (event.target instanceof Element && event.target.closest('[data-component="menu-v2-content"]'))
                event.preventDefault()
            }}
            onOpenChange={(open) => drawer.dispatch({ type: "drawer.changed", open })}
            onContentPresentChange={(present) => drawer.dispatch({ type: "content.present", present })}
          >
            <MobileDrawerTrigger
              data-slot="mobile-tabs-trigger"
              class="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[6px] px-2 text-[13px] leading-4 text-v2-text-text-base focus-visible:-outline-offset-2 [app-region:no-drag]"
              aria-label={language.t("sidebar.sessions")}
            >
              <Show when={mobileTarget()} fallback={<Icon name="sessions-stack" class="shrink-0" />}>
                {(tab) => (
                  <span data-slot="project-avatar-slot" class="flex size-4 shrink-0 items-center justify-center">
                    <Show
                      when={session()}
                      fallback={
                        tab().type === "draft" ? (
                          <Icon name="edit" />
                        ) : (
                          <span
                            class="block size-4 rounded-[3px] border border-v2-border-border-muted"
                            aria-hidden="true"
                          />
                        )
                      }
                    >
                      {(value) => (
                        <SessionTabAvatarView
                          project={currentProject()}
                          directory={value().location.directory}
                          unread={currentStatus.unread() && !currentStatus.loading()}
                        />
                      )}
                    </Show>
                  </span>
                )}
              </Show>
              <span data-slot="mobile-tab-title" dir="auto" class="min-w-0 flex-1 truncate text-start">
                {currentTitle()}
              </span>
              <Show when={!mobileStop() && (preparing() || currentStatus.loading())}>
                <ActivityRing />
              </Show>
            </MobileDrawerTrigger>
            <MobileDrawerContent>
              <MobileDrawerLabel class="sr-only">{language.t("sidebar.sessions")}</MobileDrawerLabel>
              <div data-slot="mobile-tabs-drawer" data-corvu-no-drag>
                <div ref={drawerList} tabIndex={-1} class="outline-none" data-slot="mobile-tabs-drawer-list">
                  <NavigationSessions navigation={navigation} drawer onNavigate={closeMobileTabs} />
                </div>
                <MobileNavigationFooter
                  drawer
                  onNewSession={() => {
                    openNewSession()
                    closeMobileTabs()
                  }}
                  onSettings={() => drawer.dispatch({ type: "settings.requested" })}
                />
              </div>
            </MobileDrawerContent>
          </MobileDrawer>
        </Show>
        <Show when={!mobile() && props.sidebarMount} keyed>
          {(mount) => (
            <Portal mount={mount} ref={(element) => (element.className = "flex size-full min-h-0 flex-col")}>
              <Show when={!windows()}>
                <div
                  data-slot="sidebar-header"
                  data-has-action={actionInSidebarHeader() || linux() ? "" : undefined}
                  class="flex w-full shrink-0 gap-2"
                  classList={{
                    "items-start pt-2.5 pb-[3px]": actionInSidebarHeader(),
                    "mb-0.5 h-12 items-center": !actionInSidebarHeader(),
                  }}
                  style={{
                    "min-height": mac() ? `${macTrafficLightsTopClearance / zoom()}px` : undefined,
                  }}
                  data-tauri-drag-region
                >
                  <Show when={macTrafficLights()}>
                    {/* The sidebar's start padding already covers part of the traffic lights. */}
                    <div
                      class="shrink-0"
                      style={{
                        width: `calc(${macVerticalTrafficLights(zoom()).width / zoom()}px - var(--sidebar-inset-start))`,
                      }}
                      aria-hidden="true"
                    />
                  </Show>
                  <Show when={linux()}>
                    {/* The menu glyph sits 2px further into its slot than the sidebar icons sit into their rows. */}
                    <div class="-ms-0.5 shrink-0">
                      <WindowsAppMenu command={command} platform={platform} />
                    </div>
                  </Show>
                  <div class="flex-1" />
                  <SidebarToggle handoff="out" />
                </div>
              </Show>
              <SidebarSelectionProvider enabled={sidebarMultiSelect()}>
                <NavigationSessions navigation={navigation} onNewSession={openNewSession} actions={sidebarActions()} />
                <SidebarSelectionBar />
              </SidebarSelectionProvider>
              <Show when={titlebarItems.ids().length > 0}>
                <div data-slot="vertical-tabs-footer" class="mt-2 flex w-full shrink-0 flex-col">
                  <TitlebarItems items={titlebarItems} vertical />
                </div>
              </Show>
            </Portal>
          )}
        </Show>
        <Show when={mobileStop()} keyed>
          {(stop) => <MobileSessionStop stop={() => mobileStop() === stop && stop()} />}
        </Show>
        <Show when={mobile()} fallback={<div class="flex-1" />}>
          <div class="relative z-20 flex shrink-0 items-center justify-end gap-0 overflow-visible">
            <TitlebarItems items={titlebarItems} />
          </div>
        </Show>
      </div>
    )
  }
}

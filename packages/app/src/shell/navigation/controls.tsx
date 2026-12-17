import { createSignal, onCleanup, Show, untrack } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Icon } from "@opencode/ui/icon"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import { useCommand } from "@/shell/commands/command"
import { MobileDrawer, MobileDrawerContent, MobileDrawerLabel, MobileDrawerTrigger } from "@/shell/mobile-drawer"
import { SidebarAction } from "@/shell/titlebar/sidebar-action"
import {
  INITIAL_MOBILE_TABS_STATE,
  selectMobileTabsOpen,
  transitionMobileTabs,
  type MobileTabsEvent,
} from "@/shell/titlebar/mobile-tabs-machine"

function GroupingToggle(props: { drawer?: boolean }) {
  const language = useLanguage()
  const settings = useSettings()
  const key = () => (props.drawer ? "drawerGrouped" : "grouped")
  const grouped = () => settings.navigation.get()[key()]

  return (
    <button
      type="button"
      data-action="navigation-toggle-grouping"
      data-slot="navigation-grouping-toggle"
      aria-label={language.t("navigation.toggleGrouping")}
      aria-pressed={grouped()}
      onClick={() => settings.navigation.set({ [key()]: !grouped() })}
    >
      <Icon name={grouped() ? "folder" : "bullet-list"} />
    </button>
  )
}

export function SidebarSettingsRow(props: { current: boolean; onSettings: () => void }) {
  const language = useLanguage()
  const command = useCommand()

  return (
    <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-0.5 pe-0.5">
      <SidebarAction
        action="vertical-tabs-settings"
        icon="settings-gear"
        label={language.t("sidebar.settings")}
        keybind={command.keybindParts("settings.open")}
        current={props.current}
        onClick={props.onSettings}
      />
      <GroupingToggle />
    </div>
  )
}

/** Both sheets wait for the exit transition before opening Settings. */
export function createNavigationDrawer(onSettings: () => void) {
  const [state, setState] = createSignal(INITIAL_MOBILE_TABS_STATE)
  let timer: ReturnType<typeof setTimeout> | undefined

  const dispatch = (event: MobileTabsEvent) => {
    const previous = untrack(state)
    const next = transitionMobileTabs(previous, event)
    if (next.state !== previous) setState(next.state)
    for (const effect of next.effects) {
      if (effect.type === "settings.open") {
        onSettings()
        continue
      }
      clearTimeout(timer)
      timer = undefined
      if (effect.type === "timer.start") {
        timer = setTimeout(() => dispatch({ type: "close.timed-out", attempt: effect.attempt }), effect.timeoutMs)
      }
    }
  }
  onCleanup(() => dispatch({ type: "disposed" }))
  return { dispatch, open: () => selectMobileTabsOpen(state()) }
}

export function MobileNavigationFooter(props: { drawer?: boolean; onNewSession: () => void; onSettings: () => void }) {
  const language = useLanguage()

  return (
    <div data-slot="mobile-tabs-actions">
      <GroupingToggle drawer={props.drawer} />
      <button
        type="button"
        data-action="mobile-tabs-new-session"
        aria-label={language.t("command.session.new")}
        onClick={props.onNewSession}
      >
        <Icon name="plus" size="large" />
      </button>
      <Show when={props.drawer} fallback={<MobileMoreMenu onSettings={props.onSettings} />}>
        <button
          type="button"
          data-action="mobile-tabs-settings"
          aria-label={language.t("sidebar.settings")}
          onClick={props.onSettings}
        >
          <Icon name="settings-gear" size="large" />
        </button>
      </Show>
    </div>
  )
}

function MobileMoreMenu(props: { onSettings: () => void }) {
  const language = useLanguage()
  const navigate = useNavigate()
  const { dispatch, open } = createNavigationDrawer(props.onSettings)
  const go = (path: string) => {
    dispatch({ type: "close" })
    navigate(path)
  }

  return (
    <MobileDrawer
      open={open()}
      onOpenChange={(open) => dispatch({ type: "drawer.changed", open })}
      onContentPresentChange={(present) => dispatch({ type: "content.present", present })}
    >
      <MobileDrawerTrigger
        type="button"
        aria-label={language.t("common.moreOptions")}
        data-action="mobile-navigation-more"
      >
        <Icon name="outline-dots" size="large" />
      </MobileDrawerTrigger>
      <MobileDrawerContent>
        <MobileDrawerLabel class="sr-only">{language.t("common.moreOptions")}</MobileDrawerLabel>
        <div data-slot="mobile-navigation-more" data-corvu-no-drag>
          <button type="button" onClick={() => go("/sessions")}>
            <Icon name="sessions-stack" />
            {language.t("navigation.allSessions")}
          </button>
          <button type="button" onClick={() => go("/automations")}>
            <Icon name="clock" />
            {language.t("automations.title")}
          </button>
          <button type="button" onClick={() => dispatch({ type: "settings.requested" })}>
            <Icon name="settings-gear" />
            {language.t("sidebar.settings")}
          </button>
        </div>
      </MobileDrawerContent>
    </MobileDrawer>
  )
}

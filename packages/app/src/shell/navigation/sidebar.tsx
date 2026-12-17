import { createEffect, createMemo, createSignal, onCleanup, Show, startTransition, type JSX } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { useLocation, useNavigate } from "@solidjs/router"
import { Schema } from "effect"
import { Menu } from "@opencode/ui/menu"
import { useLanguage } from "@/runtime/i18n/language"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { createMobile } from "@/runtime/platform/layout"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { createSessionExporter } from "@/session/commands/export-session"
import { useSettings } from "@/settings/model"
import { useSettingsSurface } from "@/settings/surface"
import { createProjectSessionActions } from "@/shell/tabs/project-sessions"
import { useTabs } from "@/shell/tabs/tabs"
import { usePins } from "@/shell/titlebar/pinned-area"
import { draftKey, navigationKey, type NavigationKey, type RowKey, type SessionRow } from "./model"
import { createAutoArchive, createNavigationArchive, nextAfterRemoval } from "./archive"
import type { NavigationGroupsStore } from "./groups"
import { NavigationList } from "./list"
import { NavigationRowActionButtons, toggleRowAction } from "./row-actions"
import { layoutLines, shownLayout } from "./row-layout"
import { createNavigationSource } from "./source"
import { localeWeekStart, navigationView } from "./view"

const SessionsViewSchema = Persistence.struct({
  collapsed: Persistence.record(Schema.Boolean),
  expanded: Persistence.record(Schema.Number),
})

/**
 * The session source, visible order and removal handling outlive a sidebar or drawer mount.
 */
export function createNavigationWindow(groups: NavigationGroupsStore, ready: () => boolean) {
  const settings = useSettings()
  const tabs = useTabs()
  const source = createNavigationSource(ready)

  const [announcement, setAnnouncement] = createSignal("")

  // The same text twice in a row is announced again.
  const announce = (text: string) => {
    setAnnouncement("")
    queueMicrotask(() => setAnnouncement(text))
  }

  createAutoArchive({ source, announce })

  const [state, setState] = persisted(Persist.window("navigation.sessions"), SessionsViewSchema, {
    collapsed: {},
    expanded: {},
  })

  const weekStart = localeWeekStart(navigator.language)

  // Removal shortcuts follow the mobile drawer's order away from Home, even while it is closed.
  const location = useLocation()
  const mobile = createMobile()
  const surface = createMemo(() => (!mobile() ? "sidebar" : location.pathname === "/" ? "home" : "drawer"))
  const view = createMemo(() => {
    const preferences = settings.navigation.get()
    const grouped = surface() === "drawer" ? preferences.drawerGrouped : preferences.grouped
    return navigationView(
      {
        sessions: source.sessions(),
        drafts: source.drafts(),
        pins: source.pins(),
        groups: groups.state(),
        selected: source.selected(),
        open: source.open(),
        now: source.now(),
        weekStart,
        servers: source.servers(),
        projects: source.projects(),
        view: { collapsed: state.collapsed, expanded: state.expanded },
        hiddenUntilReply: source.hiddenUntilReply(),
      },
      grouped ? preferences : { ...preferences, groupBy: "none" },
    )
  })
  const scroll = { main: 0, drawer: 0 }

  const open = (key: RowKey) => {
    const local = tabs.visible.find((tab) =>
      tab.type === "draft"
        ? draftKey(tab.draftID) === key
        : navigationKey(tab.server, tab.sessionId) === key && tabs.pendingSession(tab.server, tab.sessionId),
    )

    if (local) return tabs.select(local)

    const entry = source.entryOf(key)

    if (!entry) return

    void startTransition(() => {
      // Sessions selects a route without adding a tab.
      tabs.select({ type: "session", server: entry.server, sessionId: entry.session.id })
      entry.ctx.projects.touch(
        entry.ctx.projects.forSession(entry.session)?.worktree ?? entry.session.location.directory,
      )
    })
  }

  // The server can remove a row before the local archive/delete request returns. Keep its
  // last visible neighbor, but never move a user who has since picked another session.
  const navigate = useNavigate()
  const successor = createMemo<{ key: RowKey; next?: RowKey } | undefined>((previous) => {
    const key = source.selected()
    if (!key) return
    const item = source.sessions().find((session) => session.key === key)
    if (previous?.key === key && (!item || item.archived)) return previous
    return { key, next: nextAfterRemoval(view(), key) }
  })
  onCleanup(
    tabs.setRemovedSessionSuccessor(({ server, sessionIDs }) => {
      const current = successor()
      if (!current || !sessionIDs.some((id) => navigationKey(server, id) === current.key)) return false
      if (current.next && view().order.includes(current.next)) open(current.next)
      else navigate("/")
      return true
    }),
  )

  return {
    source,
    announce,
    announcement,
    groups,
    mobile,
    surface,
    view,
    scroll,
    open,
    state,
    setState,
    exporter: createSessionExporter(),
  }
}

export type NavigationWindow = ReturnType<typeof createNavigationWindow>

export function NavigationAnnouncer(props: { navigation: NavigationWindow }) {
  return (
    <span class="sr-only" role="status" aria-atomic="true" data-slot="navigation-announcer">
      {props.navigation.announcement()}
    </span>
  )
}

/** The desktop sidebar, mobile Home and switcher share the window's Sessions source. */
export function NavigationSessions(props: {
  navigation: NavigationWindow
  drawer?: boolean
  onNewSession?: () => void
  onNavigate?: () => void
  /** The shell's own sidebar buttons, shown after New session. */
  actions?: JSX.Element
}) {
  const settings = useSettings()
  const language = useLanguage()
  const tabs = useTabs()
  const pins = usePins()
  const global = useGlobal()
  const settingsSurface = useSettingsSurface()
  const projectActions = createProjectSessionActions()
  const { source, groups, open, state, setState, announce, scroll, view } = props.navigation
  const surface = props.drawer ? "drawer" : "main"
  const { entryOf } = source

  const projectOf = (server: ServerConnection.Key, projectID: string) =>
    global
      .serverCtx(server)
      ?.projects.list()
      .find((project) => project.id === projectID)

  // Git info is not stored on the session, so load it for every rendered row while the row layout shows a branch.
  createEffect(() => {
    const layout = shownLayout(settings.navigation.get())

    if (!layout || !layoutLines(layout).some((line) => line.includes("branch"))) return

    source.inbox.loadBranches(
      view().sections.flatMap((section) =>
        section.rows.flatMap((row) => {
          const entry = row.kind === "session" ? entryOf(row.session.key) : undefined

          return entry ? [entry] : []
        }),
      ),
    )
  })

  const archive = createNavigationArchive({ source, view, select: open, announce })
  const setArchived = (key: NavigationKey, archived: boolean) =>
    void (archived ? archive.archiveSession(key) : archive.restoreSession(key))

  const pin = (key: NavigationKey, pinned: boolean) => {
    const item = source.sessions().find((session) => session.key === key)

    if (!item) return

    const ref = { server: item.server, sessionId: item.id }
    if (pinned) pins.pin(ref)
    else pins.unpin(ref)
    announce(language.t(pinned ? "navigation.announce.pinned" : "navigation.announce.unpinned", { title: item.title }))
  }

  const markRead = (key: NavigationKey, read: boolean) => {
    const entry = entryOf(key)

    if (!entry) return

    source.inbox.setRead(entry, read)
    announce(
      language.t(read ? "navigation.announce.markedRead" : "navigation.announce.markedUnread", {
        title: source.sessions().find((session) => session.key === key)?.title ?? "",
      }),
    )
  }

  const markSectionRead = (keys: NavigationKey[], read: boolean) => {
    const entries = keys.flatMap((key) => entryOf(key) ?? [])

    entries.forEach((entry) => source.inbox.setRead(entry, read))
    announce(
      language.plural(
        read ? "navigation.announce.markedAllRead" : "navigation.announce.markedAllUnread",
        entries.length,
      ),
    )
  }

  // Touch browsers can spend the first tap revealing hover controls. Keep actions in the long-press menu instead.
  const hover = createMediaQuery("(hover: hover)")
  const rowActions = (row: SessionRow) => (
    <NavigationRowActionButtons
      row={row}
      // Pinned rows show no pin icon, so they always offer Unpin.
      actions={(row.pinned
        ? toggleRowAction(settings.navigation.get().rowActions, "pin", true)
        : settings.navigation.get().rowActions
      ).filter((action) => action !== "archive" || canArchive(row))}
      onArchive={setArchived}
      onPin={pin}
      onMarkRead={markRead}
      onHide={archive.hideSession}
    />
  )

  return (
    <NavigationList
      exporter={props.navigation.exporter}
      view={view()}
      settings={settings.navigation.get()}
      now={source.now()}
      servers={source.servers()}
      groups={groups.groups()}
      loading={source.inbox.loading()}
      initialScroll={scroll[surface]}
      onScroll={(top) => (scroll[surface] = top)}
      actions={props.actions}
      onOpen={(key) => {
        open(key)
        props.onNavigate?.()
      }}
      onToggleSection={(id) => setState("collapsed", id, !state.collapsed[id])}
      onShowMore={(id) => {
        const section = view().sections.find((item) => item.id === id)

        if (!section) return
        setState("expanded", id, (state.expanded[id] ?? 0) + 1)
      }}
      onNewSession={props.onNewSession}
      onMarkSectionRead={markSectionRead}
      onPin={pin}
      onArchive={setArchived}
      onHide={archive.hideSession}
      onMarkRead={markRead}
      rowActions={!props.navigation.mobile() && hover() ? rowActions : undefined}
      rowMenu={(row, item) =>
        item === "archive" ? (
          <Show when={canArchive(row)}>
            <Menu.Item onSelect={() => setArchived(row.key, !away(row))}>
              {language.t(away(row) ? "navigation.rowAction.undo.archive" : "navigation.rowAction.archive")}
            </Menu.Item>
          </Show>
        ) : (
          <Show when={!away(row) && !row.surfaced}>
            <Menu.Item onSelect={() => archive.hideSession(row.key)}>
              {language.t("navigation.rowAction.hideUntilReply")}
            </Menu.Item>
          </Show>
        )
      }
      onRenameGroup={groups.rename}
      onRecolorGroup={groups.recolor}
      onUngroup={groups.ungroup}
      onEditProject={(server, projectID) => {
        const project = projectOf(server, projectID)

        if (project) settingsSurface.openProject({ server, project: project.worktree })
      }}
      onCloseProject={(server, projectID) => {
        const project = projectOf(server, projectID)

        if (project) projectActions.closeProject(server, project)
      }}
      onAssignGroup={groups.assign}
      onNewGroup={groups.create}
      onRename={(key, title) => {
        const entry = entryOf(key)

        if (entry) void source.inbox.rename(entry, title)
      }}
      onDelete={(key) => {
        const entry = entryOf(key)

        if (entry) void source.inbox.remove(entry)
      }}
      onCloseDraft={(key) => {
        const index = tabs.store.findIndex((tab) => tab.type === "draft" && draftKey(tab.draftID) === key)

        if (index !== -1) tabs.closeTab(index)
      }}
    />
  )
}

// Archived, or hidden in the Archived section: its archive action restores.
function away(row: SessionRow) {
  return row.session.archived || row.archived
}

// Only roots archive; a hidden subagent in Archived still restores.
function canArchive(row: SessionRow) {
  return row.session.parentID === undefined || (row.archived && !row.session.archived)
}

/** Drops deleted sessions from the manual groups: on `session.deleted`, and for sessions a server reports missing. */
export function createNavigationGroupsPrune(groups: NavigationGroupsStore) {
  const global = useGlobal()
  const servers = useServers()

  createEffect(() => {
    servers.visible.forEach((conn) => {
      const server = ServerConnection.key(conn)

      const data = global.serverCtx(server)?.data

      if (!data) return
      onCleanup(
        data.on("session.deleted", (event) => {
          const deleted = navigationKey(server, event.data.sessionID)

          groups.prune((key) => key !== deleted)
        }),
      )
    })
  })

  createEffect(() => {
    if (!groups.ready()) return

    groups.prune((key) => {
      const parts = key.split("\0")

      return !global.serverCtx(ServerConnection.Key.make(parts[0] ?? ""))?.data.session.missing(parts[1] ?? "")
    })
  })
}

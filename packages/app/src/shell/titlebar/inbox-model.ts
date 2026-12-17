import type { SessionInfo } from "@opencode/client/promise"
import { useQueries, useQueryClient } from "@tanstack/solid-query"
import { createComputed, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { canUseServer } from "@/runtime/server/health-machine"
import { useLanguage } from "@/runtime/i18n/language"
import { sessionBusy } from "@/shell/layout/project-avatar-state"
import { navigationKey } from "@/shell/navigation/model"
import { pathKey } from "@/workspaces/path-key"
import { parseHomeSessionIndex } from "@/home/sessions/index"
import { mergeRootSessionIndex } from "@/runtime/server/session-index"
import { sessionMayHoldRequests, sessionTreeIDs } from "@/session/requests/session-request-tree"
import { notifySessionTabsRemoved } from "./session-events"
import { errorMessage } from "@/shell/layout/helpers"
import { showToast } from "@/shell/notifications/toast"
import { createSessionRenamer } from "@/session/commands/rename-session"
import { workingSince } from "./inbox-working"
import { moveInboxSession } from "./inbox-archive"
import {
  INITIAL_INBOX_BRANCH_STATE,
  transitionInboxBranch,
  type InboxBranchEffect,
  type InboxBranchEvent,
} from "./inbox-branch-machine"
import {
  INITIAL_INBOX_SETTLE_STATE,
  selectInboxLoading,
  transitionInboxSettle,
  type InboxSettleEffect,
  type InboxSettleEvent,
} from "./inbox-settle-machine"

// Keep the immutable result opaque so Solid Query does not recursively unwrap every session.
const selectSessions = (sessions: SessionInfo[]) => () => sessions

// Root sessions fetched per server.
const INDEX_LIMIT = 50

// The index excludes archived sessions, so a view that lists them loads the newest archived ones separately.
const ARCHIVED_LIMIT = 50

export type InboxEntry = {
  key: string
  conn: ServerConnection.Any
  server: ServerConnection.Key
  ctx: ServerCtx
  session: SessionInfo
}

/**
 * Root sessions across every visible server, with request hydration and actions shared by navigation.
 */
export function createSessionInbox(archived: () => boolean) {
  const global = useGlobal()
  const servers = useServers()
  const language = useLanguage()
  const queryClient = useQueryClient()

  const rename = createSessionRenamer()

  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 60_000)
  onCleanup(() => clearInterval(timer))

  // A server that rejects our credentials has no controller, so it lists nothing until it signs in again.
  const connections = createMemo(() =>
    servers.visible.flatMap((conn) => {
      const server = ServerConnection.key(conn)
      const ctx = global.serverCtx(server)

      return ctx ? [{ conn, server, ctx }] : []
    }),
  )

  // The inbox stays mounted and rarely refetches the index, so drop sessions the server no longer has.
  const forget = (conn: ServerConnection.Any, sessionID: string) => {
    queryClient.setQueryData<SessionInfo[]>(["inbox-sessions", conn], (current) =>
      current?.filter((session) => session.id !== sessionID),
    )
    queryClient.setQueryData<SessionInfo[]>(["inbox-archived-sessions", conn], (current) =>
      current?.filter((session) => session.id !== sessionID),
    )
  }

  const findSession = (conn: ServerConnection.Any, ctx: ServerCtx, sessionID: string) =>
    queryClient.getQueryData<SessionInfo[]>(["inbox-sessions", conn])?.find((session) => session.id === sessionID) ??
    queryClient
      .getQueryData<SessionInfo[]>(["inbox-archived-sessions", conn])
      ?.find((session) => session.id === sessionID) ??
    ctx.data.session.get(sessionID)

  // Move the session between the cached indexes so it changes section before either refetches.
  const moveSession = (
    conn: ServerConnection.Any,
    sessionID: string,
    archivedAt: number | undefined,
    known?: SessionInfo,
  ) => {
    const active = queryClient.getQueryData<SessionInfo[]>(["inbox-sessions", conn])
    const archived = queryClient.getQueryData<SessionInfo[]>(["inbox-archived-sessions", conn])
    const result = moveInboxSession({ active, archived, sessionID, archivedAt, known })

    if (result.active !== active) queryClient.setQueryData<SessionInfo[]>(["inbox-sessions", conn], result.active)

    if (result.archived !== archived)
      queryClient.setQueryData<SessionInfo[]>(["inbox-archived-sessions", conn], result.archived)

    return result.found
  }

  createEffect(() => {
    connections().forEach((item) => {
      onCleanup(item.ctx.data.on("session.deleted", (event) => forget(item.conn, event.data.sessionID)))
      onCleanup(
        item.ctx.data.on("session.archived", (event) => {
          moveSession(item.conn, event.data.sessionID, event.created, item.ctx.data.session.get(event.data.sessionID))
        }),
      )
      onCleanup(
        item.ctx.data.on("session.unarchived", (event) => {
          const found = moveSession(
            item.conn,
            event.data.sessionID,
            undefined,
            item.ctx.data.session.get(event.data.sessionID),
          )

          if (!found) {
            // An older archived session outside the cached page has no local snapshot yet, so load it into known().
            void item.ctx.data.session.sync(event.data.sessionID).catch(() => undefined)
          }
        }),
      )
    })
  })

  // Keep this cache separate from Home's paginated index so changing interface modes cannot reuse a partial index.
  // One page of the newest root sessions: what needs a person is recent, and paging the whole history first made the
  // first paint wait on every session the server has.
  const queries = useQueries(() => ({
    queries: connections().map((item) => ({
      queryKey: ["inbox-sessions", item.conn] as const,
      enabled: item.ctx.sdk.connection.status() === "connected",
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        item.ctx.sdk.api.session
          .list({ limit: INDEX_LIMIT, order: "desc", parentID: null, archived: false }, { signal })
          .then((response) => parseHomeSessionIndex(response.data)),
      retry: false,
      staleTime: 30_000,
      refetchOnMount: true,
      refetchOnReconnect: true,
      select: selectSessions,
    })),
  }))

  const archivedQueries = useQueries(() => ({
    queries: connections().map((item) => ({
      queryKey: ["inbox-archived-sessions", item.conn] as const,
      enabled: archived() && item.ctx.sdk.connection.status() === "connected",
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        item.ctx.sdk.api.session
          .list({ limit: ARCHIVED_LIMIT, order: "desc", parentID: null, archived: true }, { signal })
          .then((response) => response.data),
      retry: false,
      staleTime: 30_000,
      refetchOnMount: true,
      refetchOnReconnect: true,
      select: selectSessions,
    })),
  }))

  const entries = createMemo(() =>
    connections().flatMap((item, index) => {
      const data = item.ctx.data

      // Locally known sessions come last so live archive and unarchive events win over cached indexes.
      const sessions = mergeRootSessionIndex(
        [...(queries[index]?.data?.() ?? []), ...(archived() ? (archivedQueries[index]?.data?.() ?? []) : [])],
        data.session.known(),
      )

      return data.session
        .apply(sessions)
        .map((session): InboxEntry => ({ ...item, key: navigationKey(item.server, session.id), session }))
    }),
  )

  // Rows are keyed by stable strings so live session updates do not remount them.
  const byKey = createMemo(() => new Map(entries().map((entry) => [entry.key, entry])))

  // The index can arrive before the active-session snapshot. Check unfinished runs too so pending requests
  // settle before the first paint.
  const [settleState, setSettleState] = createSignal(INITIAL_INBOX_SETTLE_STATE)
  let revealTimer: ReturnType<typeof setTimeout> | undefined

  const dispatchSettle = (event: InboxSettleEvent) =>
    untrack(() => {
      const previous = settleState()
      const next = transitionInboxSettle(previous, event)

      if (next.state !== previous) setSettleState(next.state)
      next.effects.forEach(runSettleEffect)
    })

  const runSettleEffect = (effect: InboxSettleEffect) => {
    if (effect.type === "reveal-timer.clear") {
      clearTimeout(revealTimer)
      revealTimer = undefined

      return
    }

    if (effect.type === "reveal-timer.start") {
      clearTimeout(revealTimer)
      revealTimer = setTimeout(() => {
        revealTimer = undefined
        dispatchSettle({ type: "reveal.timed-out" })
      }, effect.timeoutMs)

      return
    }

    const entry = byKey().get(effect.key)

    const requests = entry
      ? [...new Set([entry.session.id, ...entry.ctx.data.session.family(entry.session.id)])]
          .filter((id) => id === entry.session.id || sessionMayHoldRequests(entry.ctx.data, id))
          .flatMap((id) => [
            Promise.try(() => entry.ctx.data.session.permission.sync(id)),
            Promise.try(() => entry.ctx.data.session.form.sync(id)),
          ])
      : []

    void Promise.allSettled(requests).then(() => dispatchSettle({ type: "requests.settled", key: effect.key }))
  }

  // Synchronous, so a warm cache settles before the first paint without flashing the loader. A server that never
  // connects or fails its health check does not hold the screen, and the machine's reveal timer bounds one that stalls.
  createComputed(() =>
    dispatchSettle({
      type: "sync",
      hydrated: servers.hydrated(),
      serversSettled: connections().every((item, index) => {
        if (!canUseServer(global.servers.health[item.server])) return true

        return !!queries[index]?.isSuccess || !!queries[index]?.isError
      }),
      workingKeys: entries().flatMap((entry) => {
        const data = entry.ctx.data
        const busy = [entry.session.id, ...data.session.family(entry.session.id)].some((id) => sessionBusy(data, id))

        return busy || workingSince(entry.session) !== undefined ? [entry.key] : []
      }),
    }),
  )

  onCleanup(() => dispatchSettle({ type: "disposed" }))

  // Git info is not stored on the session, so load it for the rows a view shows. `branchTargets` keeps the latest row
  // per location for the lookup; the machine owns each location's phase.
  const [branchState, setBranchState] = createSignal(INITIAL_INBOX_BRANCH_STATE)
  const branchTargets = new Map<string, InboxEntry>()
  const branchTimers = new Map<number, ReturnType<typeof setTimeout>>()

  const dispatchBranch = (event: InboxBranchEvent) =>
    untrack(() => {
      const previous = branchState()
      const next = transitionInboxBranch(previous, event)

      if (next.state !== previous) setBranchState(next.state)
      next.effects.forEach(runBranchEffect)
    })

  const runBranchEffect = (effect: InboxBranchEffect) => {
    if (effect.type === "timers.clear") {
      branchTimers.forEach(clearTimeout)
      branchTimers.clear()
      branchTargets.clear()

      return
    }

    if (effect.type === "timer.clear") {
      clearTimeout(branchTimers.get(effect.attempt))
      branchTimers.delete(effect.attempt)

      return
    }

    if (effect.type === "retry.schedule") {
      branchTimers.set(
        effect.attempt,
        setTimeout(() => {
          branchTimers.delete(effect.attempt)
          dispatchBranch({ type: "retry.due", key: effect.key, attempt: effect.attempt })
        }, effect.delayMs),
      )

      return
    }

    branchTimers.set(
      effect.attempt,
      setTimeout(() => {
        branchTimers.delete(effect.attempt)
        dispatchBranch({ type: "load.timed-out", key: effect.key, attempt: effect.attempt })
      }, effect.timeoutMs),
    )
    // A synchronous throw rejects too, so every attempt settles into an event.
    void Promise.try(() => {
      const entry = branchTargets.get(effect.key)

      if (!entry) throw new Error(`No inbox row for location ${effect.key}`)
      const location = entry.ctx.data.location

      return (
        location.info(entry.session.location) ? Promise.resolve() : location.syncInfo(entry.session.location)
      ).then(() => location.vcs.sync(entry.session.location))
    }).then(
      () => dispatchBranch({ type: "load.succeeded", key: effect.key, attempt: effect.attempt }),
      () => dispatchBranch({ type: "load.failed", key: effect.key, attempt: effect.attempt }),
    )
  }

  createEffect(() =>
    dispatchBranch({
      type: "connections.changed",
      connected: connections().flatMap((item) =>
        item.ctx.sdk.connection.status() === "connected" ? [item.server] : [],
      ),
    }),
  )

  onCleanup(() => dispatchBranch({ type: "disposed" }))

  const loadBranches = (list: InboxEntry[]) => {
    list.forEach((entry) => branchTargets.set(locationKey(entry), entry))
    dispatchBranch({
      type: "enqueue",
      targets: list.map((entry) => ({ key: locationKey(entry), server: entry.server })),
    })
  }

  const requestFailed = (cause: unknown) =>
    showToast({
      title: language.t("common.requestFailed"),
      description: errorMessage(cause, language.t("common.requestFailed")),
    })

  return {
    now,
    connections,
    entries,
    /** The first load has not settled: lists would still move or claim nothing needs you. */
    loading: () => selectInboxLoading(settleState()),
    byKey,
    loadBranches,
    setRead: (entry: InboxEntry, read: boolean) => {
      if (!read) return entry.ctx.notification.session.markUnread(entry.session.id)
      // Marking viewed needs a loaded session, and rows from the index usually are not loaded.
      if (!entry.ctx.data.session.get(entry.session.id)) entry.ctx.data.session.remember(entry.session)
      entry.ctx.notification.session.markRead(entry.session.id)
    },
    rename: (entry: InboxEntry, title: string) => rename(entry.server, entry.session, title),
    /** Resolves false after the failure toast. */
    archive: (entry: InboxEntry) =>
      entry.ctx.sdk.api.session
        .update({ sessionID: entry.session.id, archived: true })
        .then(() => {
          const existing = findSession(entry.conn, entry.ctx, entry.session.id)
          moveSession(entry.conn, entry.session.id, existing?.time.archived ?? Date.now(), entry.session)
          notifySessionTabsRemoved({
            server: entry.server,
            directory: entry.session.location.directory,
            sessionIDs: sessionTreeIDs(entry.ctx.data.session.list(), entry.session.id),
          })

          return true
        })
        .catch((cause) => {
          requestFailed(cause)

          return false
        }),
    /** Resolves false after the failure toast. */
    unarchive: (entry: InboxEntry) =>
      entry.ctx.sdk.api.session
        .update({ sessionID: entry.session.id, archived: false })
        .then(() => {
          moveSession(entry.conn, entry.session.id, undefined, entry.session)

          return true
        })
        .catch((cause) => {
          requestFailed(cause)

          return false
        }),
    remove: (entry: InboxEntry) => {
      const ids = sessionTreeIDs(entry.ctx.data.session.list(), entry.session.id)

      return entry.ctx.data.session
        .remove(entry.session.id)
        .then(() => {
          forget(entry.conn, entry.session.id)
          notifySessionTabsRemoved({
            server: entry.server,
            directory: entry.session.location.directory,
            sessionIDs: ids,
          })
        })
        .catch((cause) =>
          showToast({
            title: language.t("session.delete.failed.title"),
            description: errorMessage(cause, language.t("session.delete.failed.title")),
          }),
        )
    },
  }
}

function locationKey(entry: InboxEntry) {
  return `${entry.server}\0${pathKey(entry.session.location.directory)}`
}

import { Button } from "@opencode/ui/button"
import { createMemo, Show } from "solid-js"
import { ErrorPage } from "@/shell/errors/error"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { isServerIncompatible } from "@/runtime/server/health-machine"
import { useCommand } from "@/shell/commands/command"
import { isSessionNotFoundError } from "@/runtime/server/errors"
import { ServerUnavailablePanel } from "./server-unavailable-panel"

export function SessionErrorFallback(props: { error: unknown; sessionID?: string; serverKey?: ServerConnection.Key }) {
  const activeServer = useServer()
  const command = useCommand()

  return (
    <Show
      when={!isServerIncompatible(activeServer.health)}
      fallback={
        <ServerUnavailablePanel
          reason="incompatible"
          onClose={props.sessionID ? () => command.trigger("common.goBack") : undefined}
        />
      }
    >
      <Show
        when={props.sessionID && isSessionNotFoundError(props.error, props.sessionID) ? props.sessionID : undefined}
        fallback={<ErrorPage error={props.error} />}
      >
        {(sessionID) => (
          <SessionNotFoundPanel sessionID={sessionID()} serverKey={props.serverKey ?? activeServer.key} />
        )}
      </Show>
    </Show>
  )
}

export function SessionNotFoundPanel(props: { sessionID: string; serverKey: ServerConnection.Key }) {
  const language = useLanguage()
  const server = useServers()
  const command = useCommand()

  const displayServer = createMemo(() => {
    const conn = server.list.find((item) => ServerConnection.key(item) === props.serverKey)

    return conn ? server.label(conn) : props.serverKey
  })

  return (
    <div class="flex-1 min-h-0 overflow-hidden">
      <div class="h-full px-6 pb-42 -mt-4 flex flex-col items-center justify-center text-center gap-4">
        <div class="flex flex-col items-center gap-2">
          <div class="text-16-medium text-text max-w-md">{language.t("session.error.notFound")}</div>
          <div class="text-13-regular text-text-weak max-w-md">{language.t("session.error.notFound.detail")}</div>
        </div>
        <div class="max-w-full flex flex-col items-center gap-1">
          <div class="max-w-full text-11-regular text-text-faint break-all">{displayServer()}</div>
          <code class="max-w-full rounded-[4px] px-1 py-0.5 font-mono text-xs font-medium leading-4 text-text-base break-all bg-[color-mix(in_oklch,var(--v2-text-text-base)_8%,transparent)]">
            {props.sessionID}
          </code>
        </div>
        <Button variant="neutral" size="normal" icon="arrow-left" onClick={() => command.trigger("common.goBack")}>
          {language.t("common.goBack")}
        </Button>
      </div>
    </div>
  )
}

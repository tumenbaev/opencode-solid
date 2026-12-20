import { useParams } from "@solidjs/router"
import { createMemo } from "solid-js"
import { useLayout } from "@/shell/state/layout"
import { SessionRouteKey, SessionStateKey } from "@/runtime/server/scope"
import { useWorkspaceLocation } from "@/workspaces/location"
import { useServer } from "@/runtime/server/current"
import { sessionWindowKey } from "@/shell/routes/session"
import { base64Encode } from "@opencode/util/encode"

export const useSessionLayout = () => {
  const layout = useLayout()
  const params = useParams()
  const server = useServer()
  const location = useWorkspaceLocation()
  const scope = createMemo(() => server.ctx.sdk.scope)
  const directory = createMemo(() => base64Encode(location().directory))
  const sessionKey = createMemo(() => SessionStateKey.from(scope(), SessionRouteKey.fromRoute(directory(), params.id)))

  // A child shares the root's strip and window layout, even on a direct visit.
  const root = createMemo(() => params.id && server.ctx.data.session.root(params.id))
  const regionKey = createMemo(() => {
    const id = root()
    return id ? sessionWindowKey(server.key, id) : undefined
  })
  const panelKey = createMemo(() => SessionStateKey.from(scope(), SessionRouteKey.fromRoute(directory(), root())))

  return {
    params,
    sessionKey,
    regionKey,
    tabs: createMemo(() => layout.tabs(panelKey)),
    view: createMemo(() => layout.view(sessionKey, regionKey)),
  }
}

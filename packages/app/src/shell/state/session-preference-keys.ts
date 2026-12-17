import { ServerConnection } from "@/runtime/server/registry"

const separator = "\u0000"

export function recentSessionKey(server: string, sessionID: string) {
  return `${server}${separator}${sessionID}`
}

export function recentSessionEndpoints(connections: readonly ServerConnection.Any[], ownUrl: string | undefined) {
  return new Map<string, string>(
    connections.map((conn) => {
      const key = ServerConnection.key(conn)
      const endpoint = ServerConnection.local(conn, ownUrl) ? "sidecar" : ServerConnection.http(conn)?.url

      return [key, endpoint ?? key]
    }),
  )
}

export function splitRecentSessionKey(key: string) {
  const index = key.indexOf(separator)

  if (index === -1) return

  return { server: key.slice(0, index), sessionID: key.slice(index + 1) }
}

export function removeSessionKey(keys: readonly string[], key: string, endpoints: ReadonlyMap<string, string>) {
  const target = splitRecentSessionKey(key)

  return keys.filter((value) => {
    if (value === key) return false
    const other = splitRecentSessionKey(value)

    if (!target || !other || other.sessionID !== target.sessionID) return true

    return (endpoints.get(other.server) ?? other.server) !== (endpoints.get(target.server) ?? target.server)
  })
}

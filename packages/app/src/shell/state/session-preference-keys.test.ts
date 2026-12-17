import { expect, test } from "bun:test"
import { resolveServerList, ServerConnection } from "@/runtime/server/registry"
import {
  recentSessionEndpoints,
  recentSessionKey,
  removeSessionKey,
  splitRecentSessionKey,
} from "./session-preference-keys"

test("preference keys round trip server URLs and reject keys without a separator", () => {
  const key = recentSessionKey("http://server.example:4096", "ses_1")

  expect(key).toBe("http://server.example:4096\u0000ses_1")
  expect(splitRecentSessionKey(key)).toEqual({ server: "http://server.example:4096", sessionID: "ses_1" })
  expect(splitRecentSessionKey("ses_1")).toBeUndefined()
})

test("removing a preference removes endpoint aliases but keeps other sessions and servers", () => {
  const ownUrl = "http://127.0.0.1:4096"
  const sidecar = { type: "sidecar", variant: "base", http: { url: ownUrl } } as const
  const connections = resolveServerList({
    props: [sidecar],
    stored: ["http://localhost:4096", "http://localhost:4097"].map((url) => ({ type: "http", http: { url } })),
  })
  const endpoints = recentSessionEndpoints(connections, ownUrl)
  const keys = connections.map((conn) => recentSessionKey(ServerConnection.key(conn), "ses_1"))
  const other = recentSessionKey("sidecar", "ses_2")

  expect(removeSessionKey([...keys, other], keys[1], endpoints)).toEqual([keys[2], other])
  expect(removeSessionKey(["a", "b"], "a", endpoints)).toEqual(["b"])
  expect(removeSessionKey(["a", "b"], "missing", endpoints)).toEqual(["a", "b"])
})

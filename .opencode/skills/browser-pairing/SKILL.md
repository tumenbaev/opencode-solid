---
name: browser-pairing
description: Use when opencode pair links, QR sign-in or re-pairing fail, credentials disappear after reload, or PWA navigation or a reverse proxy interferes with sign-in.
---

# Browser connections

Paths below are relative to `packages/app/src`. Keep links, QR codes and tokens out of diagnostics.

## Two redemption paths in `servers/connect/pairing.ts`

- **Opened link:** `/auth/connect/<code>` redirects to `/#pair=<code>`. `entry.tsx` claims the root once. `redeemBrowserPairing` removes the fragment before telemetry and PWA route restoration. Exchange only with the page's own origin, without cookies or redirects. Never try the last selected remote server.
- **Pasted link or QR:** `redeemPairingLink` can race several advertised addresses. One address may return 401 because another already succeeded. If none respond, the code may still be valid.

## Trace the failure

- HTML instead of JSON: check that the proxy forwards `/auth/` and `/api/` to the service instead of the SPA fallback.
- First request uses stale credentials: `runtime/server/registry.tsx` must apply `pairedServer` after synchronous hydration, unhide that server and call `flushPersisted()` before API use.
- PWA replays a code: `runtime/platform/pwa.ts` must reject pairing fragments on both save and restore of `opencode.pwa.last-route`.

On a disposable service, pair, clear cookies and reload. A spent link must leave the session connected. A fresh link must replace stale credentials for that server and survive another reload.

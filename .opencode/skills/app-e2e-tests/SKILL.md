---
name: app-e2e-tests
description: Use for Playwright journeys in packages/app/e2e, including the mocked API, SSE and PTY harness, first-mount races and mobile scroll tests.
---

# Full-app Playwright tests

Run from `packages/app`. The suite intercepts API, SSE and PTY traffic in Chromium; it does not test a live service.

```sh
bun run test:e2e:local -- e2e/regression/terminal.spec.ts
bun run typecheck:e2e
```

Dev mode reuses port 3000. Set `PLAYWRIGHT_PORT` to avoid another checkout. `PLAYWRIGHT_BASE_URL` skips both startup and building and requires HTTP.

`test:e2e:built` (also the default mode under `CI`) writes a fixture-enabled `dist`. Use a disposable checkout if the user's service reads this directory. The main suite blocks service workers; `test:service-worker` has its own config and also rebuilds `dist`.

## Fixture behavior in `e2e/utils/`

- Start with `workspace.ts` (`openSession`, `openDraft`) or `timeline.ts` (`setupTimeline`). `mock-server.ts` mutates session and project inputs. Create them per test. A 501 identifies a missing shared mock route.
- `seed` writes once per tab. Seed before navigation; reloading retains subsequent app writes.
- `holdRoute(...).arrived` signals a blocked request. For streaming, use the mock's buffered `push` or `installSseTransport`. After reload, await `transport.waitForConnection()` before sending.

## Easy-to-miss failures

- `openSession` can return before the loading header is replaced and the timeline finishes its initial scroll. Wait for the final row before hovering or measuring. A scroll closes tooltips; a detached header can report zero dimensions.
- A startup dialog can hide the app from role locators and suppress global shortcuts. Hold the response that opens it to test the underlying screen.
- `--project chromium` skips `mobile-timeline-scroll.spec.ts`. Its project is `chromium-touch-scroll`.

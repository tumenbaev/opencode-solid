## Test Hygiene

- Synchronize on observable application state, not fixed delays.
- Visibility or network completion alone may not indicate UI readiness.
- Do not retry state-changing actions.
- Do not use `.first()` or `.last()` merely to silence strictness errors.
- Assert exact outcomes and identities to catch stale or duplicate state.

## Test Ownership

- Each product area has one keeper suite in `regression/` (for example tabs, settings, review, terminal, timeline history). A new regression is a new case in that suite, not a new spec file.
- Build pages with the shared harness in `utils/` (`app.ts`, `workspace.ts`, `mock-server.ts` with `mockServers` and the mock PTY). Do not hand-write routing, storage seeding, or fixtures inside a spec. If the harness lacks something, add it to `utils/` once rather than copying setup.
- Files in `utils/` must not end in `.spec.ts` or `.test.ts`, or Playwright runs them as tests.
- Assert what the user sees and can do. Assert exact pixels or CSS values only when that measurement is the contract, and then only once, in the owning keeper.
- `stability/` (layout continuity under CPU stress, `bun run test:stability`) has its own config.

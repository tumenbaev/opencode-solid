import { describe, expect, test } from "bun:test"
import {
  FATAL_RECORD_TIMEOUT_MS,
  INITIAL_ERROR_PAGE_STATE,
  selectActionError,
  selectExportDisabled,
  selectReportDisabled,
  selectReported,
  transitionErrorPage,
  type ErrorPageEffect,
  type ErrorPageEvent,
  type ErrorPageState,
} from "./machine"

const replay = (events: ErrorPageEvent[], state = INITIAL_ERROR_PAGE_STATE) =>
  events.reduce<{ state: ErrorPageState; effects: ErrorPageEffect[] }>(
    (current, event) => {
      const next = transitionErrorPage(current.state, event)

      return { state: next.state, effects: [...current.effects, ...next.effects] }
    },
    { state, effects: [] },
  )

const presented: ErrorPageEvent = { type: "error.presented" }

const exportLogs: ErrorPageEvent = { type: "export.clicked", available: true }

describe("error page actions", () => {
  test("starting an action clears the previous action's error", () => {
    const failed = replay([presented, exportLogs, { type: "action.failed", attempt: 1, error: "Export failed" }]).state
    expect(selectActionError(failed)).toBe("Export failed")

    const exporting = transitionErrorPage(failed, exportLogs)
    expect(exporting.state.status).toBe("exporting")
    expect(selectActionError(exporting.state)).toBeUndefined()
    expect(exporting.effects).toMatchObject([{ type: "logs.export", attempt: 2 }])
  })

  test("a crash that failed to record does not block Export Logs", () => {
    const start = replay([presented])
    expect(start.effects).toEqual([{ type: "fatal.record", attempt: 1, timeoutMs: FATAL_RECORD_TIMEOUT_MS }])

    const unrecorded = transitionErrorPage(start.state, { type: "fatal.settled", attempt: 1, recorded: false }).state
    const exporting = transitionErrorPage(unrecorded, exportLogs)
    expect(exporting.effects).toEqual([
      {
        type: "logs.export",
        attempt: 1,
        fatalAttempt: 1,
        recordFirst: true,
        recordTimeoutMs: FATAL_RECORD_TIMEOUT_MS,
      },
    ])
    expect(transitionErrorPage(exporting.state, { type: "action.succeeded", attempt: 1 }).state.status).toBe("idle")
  })

  test("a recorded crash exports at once, even when the record answered after its timeout", () => {
    const late = replay([
      presented,
      { type: "fatal.settled", attempt: 1, recorded: false },
      { type: "fatal.settled", attempt: 1, recorded: true },
      exportLogs,
    ])

    expect(late.effects.at(-1)).toMatchObject({ type: "logs.export", recordFirst: false })
  })

  test("the first click claims the action and later clicks wait", () => {
    const exporting = replay([presented, exportLogs]).state
    expect(selectExportDisabled(exporting)).toBe(true)
    for (const event of [exportLogs]) {
      const again = transitionErrorPage(exporting, event)
      expect(again.state).toBe(exporting)
      expect(again.effects).toEqual([])
    }
  })

  test("results of an earlier action are ignored", () => {
    const exporting = replay([presented, exportLogs, { type: "action.succeeded", attempt: 1 }, exportLogs]).state
    expect(exporting).toMatchObject({ status: "exporting", attempt: 2 })

    for (const event of [
      { type: "action.succeeded", attempt: 1 },
      { type: "action.failed", attempt: 1, error: "late" },
    ] satisfies ErrorPageEvent[])
      expect(transitionErrorPage(exporting, event).state).toBe(exporting)
  })

  test("an unavailable export does not start an action", () => {
    const idle = replay([presented]).state
    expect(transitionErrorPage(idle, { type: "export.clicked", available: false }).state).toBe(idle)
  })

  test("a new error resets the report and the action error, and records the new crash", () => {
    const reported = replay([
      presented,
      { type: "sentry.loaded", enabled: true },
      { type: "report.clicked" },
      exportLogs,
      { type: "action.failed", attempt: 1, error: "Export failed" },
    ])

    expect(reported.effects).toContainEqual({ type: "sentry.capture" })
    expect(selectReported(reported.state)).toBe(true)
    expect(selectReportDisabled(reported.state)).toBe(true)

    const next = transitionErrorPage(reported.state, presented)
    expect(next.state).toEqual({ status: "idle", attempt: 1, fatalAttempt: 2, fatal: "recording", report: "ready" })
    expect(selectActionError(next.state)).toBeUndefined()
    expect(next.effects).toEqual([{ type: "fatal.record", attempt: 2, timeoutMs: FATAL_RECORD_TIMEOUT_MS }])
    // The previous crash's record answers late.
    expect(transitionErrorPage(next.state, { type: "fatal.settled", attempt: 1, recorded: true }).state).toBe(
      next.state,
    )
  })

  test("an action still running when a new error arrives keeps the page busy until it settles", () => {
    for (const start of [exportLogs]) {
      const busy = replay([presented, { type: "sentry.loaded", enabled: true }, { type: "report.clicked" }, start])
      const next = transitionErrorPage(busy.state, presented)

      expect(next.state).toMatchObject({ status: busy.state.status, attempt: 1, fatalAttempt: 2, report: "ready" })
      expect(selectExportDisabled(next.state)).toBe(true)

      // A click meanwhile does not start a second action beside the first.
      for (const event of [exportLogs])
        expect(transitionErrorPage(next.state, event).state).toBe(next.state)

      // The running action settles; late duplicates then change nothing.
      const failed = transitionErrorPage(next.state, { type: "action.failed", attempt: 1, error: "Export failed" })
      expect(selectActionError(failed.state)).toBe("Export failed")
      expect(transitionErrorPage(failed.state, { type: "action.failed", attempt: 1, error: "late" }).state).toBe(
        failed.state,
      )
    }
  })

  test("Report stays hidden until Sentry is enabled, and sends once", () => {
    const idle = replay([presented, { type: "sentry.loaded", enabled: false }]).state
    expect(transitionErrorPage(idle, { type: "report.clicked" }).effects).toEqual([])

    const reported = replay([{ type: "sentry.loaded", enabled: true }, { type: "report.clicked" }], idle).state
    expect(transitionErrorPage(reported, { type: "report.clicked" }).effects).toEqual([])
  })

  test("disposal ignores every later event", () => {
    const disposed = replay([presented, exportLogs, { type: "disposed" }]).state
    expect(disposed.status).toBe("disposed")

    for (const event of [{ type: "action.succeeded", attempt: 2 }, presented, exportLogs] satisfies ErrorPageEvent[])
      expect(transitionErrorPage(disposed, event).state).toBe(disposed)
  })
})

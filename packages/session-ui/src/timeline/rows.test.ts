import { describe, expect, test } from "bun:test"
import type { SessionMessageAssistant, SessionMessageInfo, SessionStatus } from "@opencode/client/promise"
import { createRoot } from "solid-js"
import { labTool } from "../lab/current-session-scenarios"
import { createTimelineProjection } from "./projection"
import { timelinePresets, type TimelineDetail } from "./detail"
import { TimelineRow } from "./timeline-row"

const compact = timelinePresets[2].value
const everything = timelinePresets[0].value
const user = (id = "user", created = 1) =>
  ({ id, type: "user", text: id, time: { created } }) satisfies SessionMessageInfo
const step = (id: string, fields: Partial<SessionMessageAssistant> = {}): SessionMessageAssistant => ({
  id,
  type: "assistant",
  agent: "build",
  model: { id: "model", providerID: "provider" },
  content: [],
  time: { created: 2, completed: 3 },
  ...fields,
})
const answer = (text: string) => ({ type: "text", text }) as const
const notice = {
  id: "notice",
  type: "synthetic",
  text: "done",
  description: "Background work completed",
  time: { created: 5 },
} satisfies SessionMessageInfo
const failedIdle = (error: NonNullable<SessionMessageAssistant["error"]>, created = 4) =>
  ({ id: "idle", type: "idle", outcome: "failed", error, time: { created } }) satisfies SessionMessageInfo

function project(
  messages: SessionMessageInfo[],
  options: {
    status?: SessionStatus
    detail?: TimelineDetail
    pending?: string[]
    compactions?: string[]
    turnDiffs?: boolean
  } = {},
) {
  return createRoot((dispose) => {
    const projection = createTimelineProjection({
      sessionMessages: () => messages,
      status: () => options.status ?? { type: "idle" },
      timelineDetail: () => options.detail ?? compact,
      pendingInputIDs: () => new Set(options.pending),
      queuedCompactionIDs: () => options.compactions ?? [],
      turnDiffs: () => options.turnDiffs ?? false,
    })
    const result = { rows: projection.rows(), active: projection.activeMessageID() }
    dispose()
    return result
  })
}

const tags = (rows: TimelineRow.TimelineRow[]) => rows.map((row) => row._tag)
const groups = (rows: TimelineRow.TimelineRow[]) =>
  rows.flatMap((row) =>
    row._tag === "AssistantPart"
      ? [[row.group.type, ...(row.group.type === "part" ? [row.group.ref] : row.group.refs).map((ref) => ref.partID)]]
      : [],
  )

describe("timeline rows", () => {
  test("keeps a user shell command as its own turn without repeating its completion notice", () => {
    const { rows, active } = project([
      user(),
      {
        id: "command",
        type: "shell",
        shellID: "sh_1",
        command: "pwd",
        status: "exited",
        exit: 0,
        output: { output: "/repo", cursor: 5, size: 5, truncated: false },
        time: { created: 2, completed: 3 },
      },
      {
        ...notice,
        metadata: { source: "shell", shellID: "sh_1", state: "completed" },
      },
    ])
    expect(rows.map(TimelineRow.key)).toEqual(["user-message:user", "turn-gap:command", "shell:command"])
    expect(active).toBe("command")
  })

  test("does not infer thinking from an optimistic prompt without an assistant step", () => {
    const { rows, active } = project([user(), user("optimistic", 2)], { status: { type: "busy" } })
    expect(rows.map(TimelineRow.key)).toEqual(["user-message:user", "turn-gap:optimistic", "user-message:optimistic"])
    expect(active).toBe("optimistic")
  })

  test("places queued compactions after live status and before pending prompts, but after background reports", () => {
    const report = {
      ...notice,
      metadata: { source: "subagent", state: "completed", childID: "child", agent: "explore" },
    } satisfies SessionMessageInfo
    const { rows, active } = project(
      [user(), step("working", { content: [answer("Working")], time: { created: 2 } }), user("steer", 4), report],
      { status: { type: "busy" }, pending: ["steer", report.id], compactions: ["inb_1", "inb_2"] },
    )
    expect(rows.map(TimelineRow.key)).toEqual([
      "user-message:user",
      "assistant-part:part:part:working:working:text:0",
      "assistant-part:subagent:events:notice",
      "activity",
      "compaction-queued:inb_1",
      "compaction-queued:inb_2",
      "turn-gap:steer",
      "user-message:steer",
    ])
    expect(rows.slice(2, 6).map((row) => row.userMessageID)).toEqual(["user", "user", "user", "user"])
    expect(active).toBe("user")
  })

  test("keeps the live thought with its prompt above a notice and a pending steer", () => {
    const { rows } = project(
      [
        user(),
        step("working", {
          content: [{ type: "reasoning", text: "Thinking", time: { created: 2 } }],
          time: { created: 2 },
        }),
        notice,
        user("steer", 6),
      ],
      { detail: everything, status: { type: "busy" }, pending: ["steer"] },
    )
    expect(rows.map(TimelineRow.key)).toEqual([
      "user-message:user",
      "thinking:user",
      "notice:notice",
      "activity",
      "turn-gap:steer",
      "user-message:steer",
    ])
    expect(rows[1]).toMatchObject({ ref: { messageID: "working", partID: "working:reasoning:0" } })
  })

  test("keeps a location switch between reads and later grouped skill instructions", () => {
    const { rows } = project([
      user(),
      step("work", { content: [labTool("read", "read", "completed", {})] }),
      { id: "moved", type: "location-switched", location: { directory: "/tmp/next" }, time: { created: 4 } },
      { id: "skill", type: "skill", skill: "review", name: "Review", text: "instructions", time: { created: 5 } },
    ])
    expect(rows.map(TimelineRow.key)).toEqual([
      "user-message:user",
      "assistant-part:context:context:work:read",
      "notice:moved",
      "assistant-part:context:message:skill",
    ])
  })

  test("keeps assistant errors and retries before later notices without repeating the retry error", () => {
    const error = { type: "ProviderError", message: "rate limited" }
    const blocked = project([user(), step("work", { content: [answer("Partial answer")], error }), notice], {
      detail: everything,
    }).rows
    expect(tags(blocked)).toEqual(["UserMessage", "AssistantPart", "Error", "Notice"])

    const retry = project(
      [user(), step("work", { error, retry: { attempt: 2, at: 10, error }, time: { created: 2 } }), notice],
      { detail: everything, status: { type: "retry", attempt: 2, next: 10, message: error.message } },
    ).rows
    expect(tags(retry)).toEqual(["UserMessage", "Retry", "Notice"])
    expect(retry[1]).toEqual(
      new TimelineRow.Retry({ userMessageID: "user", attempt: 2, next: 10, message: error.message }),
    )
  })

  test("removes an earlier assistant error when a later step resumes work across a notice", () => {
    const { rows } = project(
      [
        user(),
        step("failed", { error: { type: "ProviderError", message: "temporary failure" } }),
        notice,
        step("resumed", { content: [answer("Streaming again")], time: { created: 6 } }),
      ],
      { detail: everything, status: { type: "busy" } },
    )
    expect(rows.map(TimelineRow.key)).toEqual([
      "user-message:user",
      "notice:notice",
      "assistant-part:part:part:resumed:resumed:text:0",
    ])
  })

  test("keeps context row keys unique when tool IDs repeat across assistant messages", () => {
    const { rows } = project([
      user(),
      step("first", { content: [labTool("same", "read", "completed", {})] }),
      step("middle", { content: [answer("Next")] }),
      step("last", { content: [labTool("same", "grep", "completed", {})] }),
    ])
    expect(rows.map(TimelineRow.key)).toEqual([
      "user-message:user",
      "assistant-part:context:context:first:same",
      "assistant-part:part:part:middle:middle:text:0",
      "assistant-part:context:context:last:same",
    ])
  })

  test("groups adjacent separate reads, split by thoughts, images, and failures", () => {
    const { rows } = project(
      [
        user(),
        step("work", {
          content: [
            labTool("first", "read", "completed", { path: "src/a.ts" }),
            labTool("second", "read", "running", { path: "src/b.ts" }),
            { type: "reasoning", text: "Keep reading." },
            labTool("third", "read", "completed", { path: "src/c.ts" }),
            labTool("image", "read", "completed", { path: "src/logo.png" }),
            labTool("failed", "read", "error", { path: "src/missing.ts" }),
            labTool("fourth", "read", "completed", { path: "src/d.ts" }),
          ],
        }),
      ],
      { detail: everything },
    )
    expect(groups(rows)).toEqual([
      ["read", "first", "second"],
      ["part", "work:reasoning:0"],
      ["read", "third"],
      ["part", "image"],
      ["part", "failed"],
      ["read", "fourth"],
    ])
  })

  test("keeps failed edits between separate file change groups", () => {
    const { rows } = project(
      [
        user(),
        step("work", {
          content: [
            labTool("patch", "patch", "completed", {}),
            labTool("edit", "edit", "running", {}),
            labTool("failed", "patch", "error", { patchText: "failed change" }),
            labTool("write", "write", "completed", {}),
          ],
        }),
      ],
      { detail: everything },
    )
    expect(groups(rows)).toEqual([
      ["file", "patch", "edit"],
      ["part", "failed"],
      ["file", "write"],
    ])
  })

  test("shows failed idle errors without duplicating a step error", () => {
    const unavailable = { type: "provider.no-route", message: "Model unavailable: opencode/gpt-5.2" }
    const failed = new TimelineRow.Error({ userMessageID: "user", text: unavailable.message })

    const before = project([user(), failedIdle(unavailable), notice], { detail: everything }).rows
    expect(tags(before)).toEqual(["UserMessage", "Error", "Notice"])
    expect(before[1]).toEqual(failed)

    const between = project([
      user(),
      step("work", { content: [labTool("read", "read", "completed", {})], finish: "tool-calls" }),
      failedIdle(unavailable),
    ]).rows
    expect(tags(between)).toEqual(["UserMessage", "AssistantPart", "Error"])
    expect(between.at(-1)).toEqual(failed)

    const duplicate = project([
      user(),
      step("work", { error: unavailable, finish: "error" }),
      failedIdle(unavailable),
    ]).rows
    expect(tags(duplicate)).toEqual(["UserMessage", "Error"])
    expect(duplicate.at(-1)).toEqual(failed)

    const exhausted = { type: "aborted", message: "Execution was interrupted repeatedly and will not resume." }
    const interrupted = project([
      user(),
      step("work", { error: { type: "aborted", message: "Step interrupted" } }),
      failedIdle(exhausted),
    ]).rows
    expect(interrupted.at(-1)).toEqual(new TimelineRow.Error({ userMessageID: "user", text: exhausted.message }))
  })

  test("summarizes a finished turn's changed files from its original prompt despite a steer", () => {
    const edit = (id: string, files: string[]) =>
      step(id, { content: [answer(id)], snapshot: { start: "tree_a", end: "tree_b", files } })
    const idle = (id: string) => ({ id, type: "idle", outcome: "succeeded", time: { created: 4 } }) as const
    const messages = [
      user("open"),
      edit("first", ["src/c.ts", "src/a.ts"]),
      user("steer", 3),
      edit("second", ["src/a.ts"]),
      idle("settled"),
      user("ask", 5),
      edit("reply", []),
      idle("unchanged"),
      user("next", 6),
      edit("working", ["src/b.ts"]),
    ]
    const status = { type: "busy" } as const
    const { rows } = project(messages, { status, turnDiffs: true })

    expect(rows.filter((row) => row._tag === "TurnDiff")).toEqual([
      new TimelineRow.TurnDiff({
        userMessageID: "steer",
        messageID: "settled",
        from: "open",
        files: ["src/a.ts", "src/c.ts"],
      }),
    ])
    expect(rows.map(TimelineRow.key).slice(4, 8)).toEqual([
      "assistant-part:part:part:second:second:text:0",
      "turn-diff:settled",
      "turn-gap:ask",
      "user-message:ask",
    ])
    expect(project(messages, { status }).rows.some((row) => row._tag === "TurnDiff")).toBe(false)
  })
})

describe("provider failure rows", () => {
  type ProviderError = NonNullable<SessionMessageAssistant["error"]>
  const refused = (error: ProviderError) =>
    project([user(), step("work", { error, finish: "error", time: { created: 2, completed: 1_000 } })]).rows.at(-1)

  test("shows free and Go usage resets relative to the failure, not the opening prompt", () => {
    const free = { type: "provider.free-limit", message: "Free usage limit reached.", retryAfterMs: 60_000 }
    expect(refused(free)).toEqual(
      new TimelineRow.Error({ userMessageID: "user", text: free.message, kind: "free-limit", resetAt: 61_000 }),
    )
    expect(project([user(), failedIdle(free, 2_000)]).rows.at(-1)).toMatchObject({
      kind: "free-limit",
      resetAt: 62_000,
    })
    expect(refused({ ...free, retryAfterMs: 9_000_000_000_000_000 })).toEqual(
      new TimelineRow.Error({ userMessageID: "user", text: free.message, kind: "free-limit" }),
    )
    expect(
      refused({ type: "provider.go-limit", message: "Go usage limit reached.", retryAfterMs: 25 * 86_400_000 }),
    ).toMatchObject({ kind: "go-limit", resetAt: 1_000 + 25 * 86_400_000 })
    const quota = { type: "provider.quota", message: "Credit limit exceeded.", retryAfterMs: 60_000 }
    expect(refused(quota)).toEqual(new TimelineRow.Error({ userMessageID: "user", text: quota.message }))
  })

  test("reads Console's budget reset from both its own envelope and Google's ErrorInfo", () => {
    const message = "Budget reached."
    const resetsAt = "2026-11-01T00:00:00.000Z"
    const resetAt = Date.UTC(2026, 10, 1)
    const direct = {
      type: "error",
      error: { type: "BudgetLimitError", message },
      metadata: { coverage: "models", resetsAt },
    }
    const google = {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message,
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "BudgetLimitError",
            domain: "opencode.ai",
            metadata: { coverage: "all", resetsAt },
          },
        ],
      },
    }
    expect(
      refused({
        type: "provider.model-budget-limit",
        message,
        status: 429,
        response: { body: JSON.stringify(direct) },
      }),
    ).toMatchObject({ kind: "model-budget-limit", resetAt })
    expect(
      refused({ type: "provider.budget-limit", message, status: 429, response: { body: JSON.stringify(google) } }),
    ).toMatchObject({ kind: "budget-limit", resetAt })
    expect(refused({ type: "provider.budget-limit", message, status: 429 })).toEqual(
      new TimelineRow.Error({ userMessageID: "user", text: message, kind: "budget-limit" }),
    )
  })

  test("offers the Go subscription step only for a recognized Console action", () => {
    const message = "An active OpenCode Go subscription is required to use OpenCode Go models."
    const page = "https://opencode.ai/console/wrk_go/go"
    const renew = { kind: "renew", url: `${page}?comeback=1` }
    const pay = { kind: "pay", url: `${page}?pay=next-month` }
    const access = (metadata: Record<string, unknown>) =>
      refused({
        type: "provider.go-access",
        message,
        status: 403,
        response: {
          body: JSON.stringify({
            error: { type: "permission_error", message },
            metadata: { workspace: "wrk_go", ...metadata },
          }),
        },
      })
    expect(access({ reason: "ended", action: renew })).toMatchObject({
      kind: "go-ended",
      goActionKind: "renew",
      goActionURL: renew.url,
    })
    expect(access({ reason: "lapsed", action: pay })).toMatchObject({
      kind: "go-lapsed",
      goActionKind: "pay",
      goActionURL: pay.url,
    })
    expect(access({ reason: "paused", resumesAt: "2027-01-10T00:00:00.000Z", action: renew })).toMatchObject({
      kind: "go-paused",
      resetAt: Date.UTC(2027, 0, 10),
    })
    for (const product of ["go-plus", "go-teams"]) {
      expect(access({ reason: "ended", product, action: renew })).toMatchObject({ goProduct: product })
    }
    expect(access({ reason: "ended", product: "go", action: renew })).toMatchObject({ goProduct: undefined })
    expect(access({ reason: "ended", action: { ...renew, url: "https://example.com/go" } })).toEqual(
      new TimelineRow.Error({ userMessageID: "user", text: message }),
    )
    expect(access({ reason: "none" })).toEqual(new TimelineRow.Error({ userMessageID: "user", text: message }))
  })

  test("recognizes an empty Console balance and keeps ordinary 402 responses as errors", () => {
    const message = "Your OpenCode Go limit is used up. Use balance is on, but your balance is empty."
    const billing = "https://opencode.ai/console/wrk_go/billing?credits=1"
    const credits = (metadata: Record<string, unknown>) =>
      refused({
        type: "provider.quota",
        message,
        status: 402,
        response: { body: JSON.stringify({ type: "error", error: { type: "CreditsError", message }, metadata }) },
      })
    expect(
      credits({ workspace: "wrk_go", source: "go_balance", action: { kind: "add_balance", url: billing } }),
    ).toMatchObject({ kind: "go-balance", goActionKind: "add_balance", goActionURL: billing })
    expect(credits({ workspace: "wrk_go", source: "balance" })).toMatchObject({ kind: "balance" })
    const ordinary = new TimelineRow.Error({ userMessageID: "user", text: message })
    expect(credits({ workspace: "wrk_go", source: "go_balance", action: { kind: "top_up", url: billing } })).toEqual(
      ordinary,
    )
    expect(
      credits({ source: "go_balance", action: { kind: "add_balance", url: "https://example.com/billing" } }),
    ).toEqual(ordinary)
    expect(credits({ workspace: "wrk_go" })).toEqual(ordinary)
  })

  test("keeps both actions on a Go usage limit when offered, or neither for a plain member", () => {
    const message = "OpenCode Go usage limit reached"
    const page = "https://opencode.ai/console/wrk_go/go"
    const action = { kind: "extra_usage", url: `${page}?use_balance=1` }
    const secondary = { kind: "upgrade", url: `${page}?upgrade=1` }
    const limited = (metadata: Record<string, unknown>) =>
      refused({
        type: "provider.go-limit",
        message,
        status: 429,
        response: {
          body: JSON.stringify({
            type: "error",
            error: { type: "GoUsageLimitError", message },
            metadata: { workspace: "wrk_go", ...metadata },
          }),
        },
      })
    expect(limited({ product: "go", limitName: "5 hour", action, secondary })).toMatchObject({
      kind: "go-limit",
      goWindow: "5 hour",
      goUseBalance: action.url,
      goUpgrade: secondary.url,
    })
    expect(limited({ product: "go-teams", limitName: "weekly", action })).toMatchObject({
      goUseBalance: action.url,
      goUpgrade: undefined,
      goProduct: "go-teams",
    })
    expect(limited({ product: "go", limitName: "monthly" })).toMatchObject({
      goUseBalance: undefined,
      goUpgrade: undefined,
    })
  })
})

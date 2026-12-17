import { describe, expect, test } from "bun:test"
import type {
  ModelRef,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo,
} from "@opencode/client/promise"
import { createRoot, createSignal } from "solid-js"
import { isServer } from "solid-js/web"
import { createStore } from "solid-js/store"
import { contentEntries, createTimelineProjection, resolveContent, reuseTimelineRows } from "./projection"
import { timelinePresets } from "./detail"
import { reasoningHeading } from "./reasoning-heading"
import { TimelineRow, type PartGroup } from "./timeline-row"

const context = (key: string, partIDs: string[], identity: { userMessageID?: string; messageID?: string } = {}) =>
  new TimelineRow.AssistantPart({
    userMessageID: identity.userMessageID ?? "user-1",
    group: {
      key,
      type: "context",
      refs: partIDs.map((partID) => ({ messageID: identity.messageID ?? "assistant-1", partID })),
    } satisfies PartGroup,
  })

const patch = (key: string, partIDs: string[], userMessageID = "user-1") =>
  new TimelineRow.AssistantPart({
    userMessageID,
    group: {
      key,
      type: "file",
      refs: partIDs.map((partID) => ({ messageID: "assistant-1", partID })),
    } satisfies PartGroup,
  })

const part = (key: string, partID: string) =>
  new TimelineRow.AssistantPart({
    userMessageID: "user-1",
    group: {
      key,
      type: "part",
      ref: { messageID: "assistant-1", partID },
    } satisfies PartGroup,
  })

const user = (userMessageID = "user-1") => new TimelineRow.UserMessage({ userMessageID })

const diff = (files: string[]) =>
  new TimelineRow.TurnDiff({ userMessageID: "user-1", messageID: "idle-1", from: "user-1", files })

const keys = (rows: TimelineRow.TimelineRow[]) => rows.map(TimelineRow.key)

describe("assistant content refs", () => {
  const assistant = (content: SessionMessageAssistant["content"]): SessionMessageAssistant => ({
    id: "assistant",
    type: "assistant",
    agent: "build",
    model: { id: "model", providerID: "provider" },
    content,
    time: { created: 0 },
  })

  const tool = (id: string): SessionMessageAssistantTool => ({
    id,
    type: "tool",
    name: "read",
    state: { status: "running", input: {}, metadata: {} },
    time: { created: 0 },
  })

  test("resolves interleaved ordinals and current store references", () => {
    const [store, setStore] = createStore({
      message: assistant([
        { type: "text", text: "" },
        { type: "reasoning", text: "", time: { created: 0 } },
        tool("read"),
        { type: "text", text: "answer" },
        { type: "reasoning", text: "thought", time: { created: 0 } },
      ]),
    })

    const ids = ["assistant:text:0", "assistant:reasoning:0", "read", "assistant:text:1", "assistant:reasoning:1"]
    const entries = contentEntries(store.message)
    expect(entries.map((entry) => entry.id)).toEqual(ids)
    ids.forEach((id, index) => {
      expect(entries[index].content).toBe(store.message.content[index])
      expect(resolveContent(store.message, id)).toBe(store.message.content[index])
    })
    const original = store.message.content[3]
    setStore("message", "content", 3, { type: "text", text: "updated" })
    expect(resolveContent(store.message, "assistant:text:1")).toBe(original)
    expect(resolveContent(store.message, "assistant:text:1")).toMatchObject({ text: "updated" })

    setStore("message", "content", () => [{ type: "text" as const, text: "replacement" }, tool("replacement-tool")])
    expect(resolveContent(store.message, "assistant:text:0")).toBe(store.message.content[0])
    expect(resolveContent(store.message, "replacement-tool")).toBe(store.message.content[1])
    expect(resolveContent(store.message, "read")).toBeUndefined()
    expect(resolveContent(store.message, "assistant:text:1")).toBeUndefined()
  })
})

describe("reuseTimelineRows", () => {
  test.each([
    {
      name: "reuses an unchanged context group",
      previous: [context("context:a", ["a", "b"])],
      rows: [context("context:a", ["a", "b"])],
      expected: ["assistant-part:context:context:a"],
      reused: [[0, 0]],
    },
    {
      name: "preserves the group key when a member is appended",
      previous: [context("context:a", ["a"])],
      rows: [context("context:a", ["a", "b"])],
      expected: ["assistant-part:context:context:a"],
      reused: [],
    },
    {
      name: "preserves a patch group key when a member is appended",
      previous: [patch("patch:a", ["a"])],
      rows: [patch("patch:a", ["a", "b"])],
      expected: ["assistant-part:file:patch:a"],
      reused: [],
    },
    {
      name: "preserves the group key when the first member is removed",
      previous: [context("context:a", ["a", "b"])],
      rows: [context("context:b", ["b"])],
      expected: ["assistant-part:context:context:a"],
      reused: [],
    },
    {
      name: "lets only the natural owner retain an old key after a split",
      previous: [context("context:a", ["a", "b"])],
      rows: [context("context:a", ["a"]), context("context:b", ["b"])],
      expected: ["assistant-part:context:context:a", "assistant-part:context:context:b"],
      reused: [],
    },
    {
      name: "preserves the file group identity when its first member becomes standalone",
      previous: [patch("part:a", ["a", "b"])],
      rows: [part("part:a", "a"), patch("part:b", ["b"])],
      expected: ["assistant-part:part:part:a", "assistant-part:file:part:a"],
      reused: [],
    },
    {
      name: "preserves the file group identity before a later standalone member",
      previous: [patch("part:a", ["a", "b"])],
      rows: [patch("part:b", ["b"]), part("part:a", "a")],
      expected: ["assistant-part:file:part:a", "assistant-part:part:part:a"],
      reused: [],
    },
    {
      name: "chooses the earliest prior key when groups merge",
      previous: [context("context:a", ["a"]), context("context:b", ["b"])],
      rows: [context("context:b", ["b", "a"])],
      expected: ["assistant-part:context:context:a"],
      reused: [],
    },
    {
      name: "reserves an old key for its natural owner when two new groups compete",
      previous: [context("context:a", ["a", "b"])],
      rows: [context("context:b", ["b"]), context("context:a", ["a"])],
      expected: ["assistant-part:context:context:b", "assistant-part:context:context:a"],
      reused: [],
    },
    {
      // A history prepend can regroup a page-boundary turn under its real user
      // message; the same parts must keep their identity across that move.
      name: "reuses context identity when the same parts move to another user message",
      previous: [context("context:a", ["a", "b"], { userMessageID: "user-1" })],
      rows: [context("context:b", ["b"], { userMessageID: "user-2" })],
      expected: ["assistant-part:context:context:a"],
      reused: [],
    },
    {
      name: "does not reuse context identity across assistant messages",
      previous: [context("context:assistant-1:a", ["a"], { messageID: "assistant-1" })],
      rows: [context("context:assistant-2:a", ["a"], { messageID: "assistant-2" })],
      expected: ["assistant-part:context:context:assistant-2:a"],
      reused: [],
    },
    {
      name: "reuses an unaffected ordinary row",
      previous: [user()],
      rows: [user()],
      expected: ["user-message:user-1"],
      reused: [[0, 0]],
    },
    {
      name: "reuses a row whose list field is equal",
      previous: [diff(["a.ts", "b.ts"])],
      rows: [diff(["a.ts", "b.ts"])],
      expected: ["turn-diff:idle-1"],
      reused: [[0, 0]],
    },
    {
      name: "replaces a row whose list field changed",
      previous: [diff(["a.ts"])],
      rows: [diff(["a.ts", "b.ts"])],
      expected: ["turn-diff:idle-1"],
      reused: [],
      replaced: [[0, 0]],
    },
    {
      name: "replaces a row whose optional field changed",
      previous: [new TimelineRow.Notice({ userMessageID: "user-1", messageID: "notice-1" })],
      rows: [new TimelineRow.Notice({ userMessageID: "user-1", messageID: "notice-1", alongside: "notice-2" })],
      expected: ["notice:notice-1"],
      reused: [],
      replaced: [[0, 0]],
    },
    {
      name: "does not create accidental key collisions",
      previous: [context("context:a", ["a", "b", "c"])],
      rows: [context("context:b", ["b"]), context("context:a", ["a"]), context("context:c", ["c"])],
      expected: [
        "assistant-part:context:context:b",
        "assistant-part:context:context:a",
        "assistant-part:context:context:c",
      ],
      reused: [],
    },
  ])("$name", ({ previous, rows, expected, reused, replaced }) => {
    const result = reuseTimelineRows([...previous], [...rows])

    expect(keys(result)).toEqual([...expected])
    expect(new Set(keys(result)).size).toBe(result.length)
    reused.forEach(([resultIndex, previousIndex]) => expect(result[resultIndex]).toBe(previous[previousIndex]))
    replaced?.forEach(([resultIndex, previousIndex]) => expect(result[resultIndex]).not.toBe(previous[previousIndex]))
  })
})

describe("timeline projection indexes", () => {
  test("builds current message, parent, context, and row indexes", () => {
    const selectedModel = { id: "selected", providerID: "provider" } satisfies ModelRef
    const assistantModel = { id: "assistant", providerID: "provider", variant: "fast" } satisfies ModelRef

    const messages = [
      { id: "agent", type: "agent-switched", agent: "explore", time: { created: 1 } },
      { id: "model", type: "model-switched", model: selectedModel, time: { created: 2 } },
      { id: "user-1", type: "user", text: "first", time: { created: 3 } },
      {
        id: "assistant-1",
        type: "assistant",
        agent: "build",
        model: assistantModel,
        content: [{ type: "text", text: "answer" }],
        time: { created: 4, completed: 5 },
      },
      {
        id: "user-2",
        type: "user",
        text: "second",
        metadata: {
          agent: "review",
          model: { modelID: "override", providerID: "custom", variant: "precise" },
        },
        time: { created: 6 },
      },
    ] satisfies SessionMessageInfo[]

    createRoot((dispose) => {
      const result = createTimelineProjection({
        sessionMessages: () => messages,
        status: () => ({ type: "busy" }),
        timelineDetail: () => timelinePresets[0].value,
      })

      expect(result.activeMessageID()).toBe("user-2")
      expect(result.messageByID().get("assistant-1")).toBe(messages[3])
      expect(result.assistantMessagesByParent().get("user-1")).toEqual(messages.filter((m) => m.type === "assistant"))
      expect(result.assistantMessagesByParent().has("user-2")).toBe(false)
      expect(result.userContextByID().get("user-1")).toEqual({ agent: "build", model: assistantModel })
      expect(result.userContextByID().get("user-2")).toEqual({
        agent: "review",
        model: { id: "override", providerID: "custom", variant: "precise" },
      })
      const rows = result.rows()
      expect(rows[result.messageRowIndex().get("user-1")!].userMessageID).toBe("user-1")
      expect(TimelineRow.key(rows[result.messageLastRowIndex().get("user-1")!])).toBe(
        "assistant-part:part:part:assistant-1:assistant-1:text:0",
      )
      expect(result.rowByKey().get("user-message:user-1")).toBe(rows.find((row) => row._tag === "UserMessage"))
      dispose()
    })
  })

  test.skipIf(isServer)("indexes a leading partial assistant turn under its projected turn ID", () => {
    const messages = [
      {
        id: "assistant-1",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "partial answer" }],
        time: { created: 2, completed: 3 },
      },
      {
        id: "assistant-2",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "final answer" }],
        time: { created: 4, completed: 5 },
      },
    ] satisfies SessionMessageInfo[]

    createRoot((dispose) => {
      const [source, setSource] = createSignal<SessionMessageInfo[]>(messages)
      const result = createTimelineProjection({
        sessionMessages: source,
        status: () => ({ type: "idle" }),
        timelineDetail: () => timelinePresets[2].value,
      })
      expect(result.activeMessageID()).toBe("assistant-1")
      expect(result.assistantMessagesByParent().get("assistant-1")).toEqual(messages)
      const original = result.rows()
      expect(keys(original)).toEqual([
        "assistant-part:part:part:assistant-1:assistant-1:text:0",
        "assistant-part:part:part:assistant-2:assistant-2:text:0",
      ])

      setSource([...messages])
      expect(result.rows()).toBe(original)

      setSource([{ id: "user-1", type: "user", text: "question", time: { created: 1 } }, ...messages])
      expect(result.activeMessageID()).toBe("user-1")
      expect(result.assistantMessagesByParent().get("user-1")).toEqual(messages)
      expect(result.assistantMessagesByParent().has("assistant-1")).toBe(false)
      expect(keys(result.rows())).toEqual(["user-message:user-1", ...keys(original)])
      dispose()
    })
  })
})

describe("reasoningHeading", () => {
  test("returns the most recent thinking summary heading as sections stream in", () => {
    const sections = [
      "**Designing Interactive Experience**\nI'm focusing on crafting a fun, tactile, and interactive visual toy.",
      "**Analyzing Reading Recommendations**\nI'm currently dissecting whether Luke Parker should read the *Throne of Glass* series.",
      "**Constructing Reader Tools**\nI'm now building out interactive tools.",
    ]

    expect(reasoningHeading(sections[0])).toBe("Designing Interactive Experience")
    expect(reasoningHeading(sections.slice(0, 2).join("\n\n"))).toBe("Analyzing Reading Recommendations")
    expect(reasoningHeading(sections.join("\n\n"))).toBe("Constructing Reader Tools")
  })

  test("keeps the previous heading while the next bold heading is still streaming", () => {
    const text = [
      "**Designing Interactive Experience**\nI'm focusing on crafting a fun, tactile, and interactive visual toy.",
      "**Analyzing Reading",
    ].join("\n\n")

    expect(reasoningHeading(text)).toBe("Designing Interactive Experience")
  })

  test("returns the latest heading across markdown heading styles and ignores inline bold spans", () => {
    expect(reasoningHeading("## First step\n\nDetails.\n\n## Second step\n\nMore details.")).toBe("Second step")
    expect(reasoningHeading("<h2>First step</h2>\n<p>Body</p>\n<h3>Second step</h3>")).toBe("Second step")
    expect(reasoningHeading("First step\n===\n\nSecond step\n---")).toBe("Second step")
    expect(reasoningHeading("**Designing Interactive Experience**\n\n**Note** that this line ends with **bold**")).toBe(
      "Designing Interactive Experience",
    )
  })
})

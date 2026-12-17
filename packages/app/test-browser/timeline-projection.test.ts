import { describe, expect, test } from "bun:test"
import type {
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionStatus,
} from "@opencode/client/promise"
import { timelinePresets } from "@opencode/session-ui/timeline/detail"
import { createTimelineProjection, resolveContent, TimelineRow } from "@opencode/session-ui/timeline/projection"
import { createComputed, createRoot } from "solid-js"
import { createStore, produce } from "solid-js/store"

const assistant = (id: string, content: SessionMessageAssistant["content"]): SessionMessageAssistant => ({
  id,
  type: "assistant",
  agent: "build",
  model: { id: "model", providerID: "provider" },
  time: { created: 2 },
  content,
})

const compact = timelinePresets[2].value
const prompt = { id: "user", type: "user", text: "question", time: { created: 1 } } satisfies SessionMessageInfo

describe("reactive timeline projection", () => {
  test("only rebuilds rows when text crosses the renderable boundary, while retaining live content", () => {
    createRoot((dispose) => {
      let visits = 0
      const [state, setState] = createStore<{ messages: SessionMessageInfo[] }>({
        messages: [
          {
            id: "old",
            type: "user",
            text: "history",
            time: { created: 0 },
            // Count visits to the old prompt when the projection decides which rows to show.
            get contextReplacement() {
              visits++
              return undefined
            },
          },
          assistant("old-answer", [{ type: "text", text: "History remains visible." }]),
          prompt,
          assistant("answer", [{ type: "text", text: "" }]),
        ],
      })

      const projection = createTimelineProjection({
        sessionMessages: () => state.messages,
        status: () => ({ type: "busy" }),
        timelineDetail: () => compact,
      })

      const update = (text: string) =>
        setState(
          "messages",
          3,
          produce((message) => {
            if (message.type === "assistant" && message.content[0].type === "text") message.content[0].text = text
          }),
        )

      const empty = projection.rows()
      visits = 0
      update(" \n\t")
      expect(projection.rows()).toBe(empty)
      expect(visits).toBe(0)

      update("The first visible answer.")
      const visible = projection.rows()
      expect(visible.length).toBe(empty.length + 1)
      expect(visible[0]).toBe(empty[0])
      expect(visits).toBeGreaterThan(0)

      visits = 0
      update("The first visible answer. More streamed words.")
      expect(projection.rows()).toBe(visible)
      expect(visits).toBe(0)
      expect(resolveContent(projection.messageByID().get("answer"), "answer:text:0")).toMatchObject({
        text: "The first visible answer. More streamed words.",
      })

      update("")
      expect(projection.rows()).toEqual(empty)
      expect(visits).toBeGreaterThan(0)
      dispose()
    })
  })

  test("moves the active turn and row indexes when a waiting prompt is delivered", () => {
    createRoot((dispose) => {
      const [state, setState] = createStore<{
        messages: SessionMessageInfo[]
        status: SessionStatus
        pending: ReadonlySet<string>
      }>({
        messages: [prompt, assistant("answer", [{ type: "text", text: "Working" }])],
        status: { type: "busy" },
        pending: new Set(),
      })

      const projection = createTimelineProjection({
        sessionMessages: () => state.messages,
        status: () => state.status,
        timelineDetail: () => compact,
        pendingInputIDs: () => state.pending,
      })
      const verify = (expected: string[]) => {
        const rows = projection.rows()
        expect(rows.map(TimelineRow.key)).toEqual(expected)
        expect([...projection.rowByKey().keys()]).toEqual(expected)
        rows.forEach((row, index) => expect(projection.rowByKey().get(expected[index])).toBe(row))
      }
      const accepted = ["user-message:user", "assistant-part:part:part:answer:answer:text:0"]
      const steer = ["turn-gap:pending", "user-message:pending"]
      verify(accepted)

      setState({
        messages: [...state.messages, { id: "pending", type: "user", text: "Steer", time: { created: 8 } }],
        pending: new Set(["pending"]),
      })
      verify([...accepted, "activity", ...steer])
      expect(projection.activeMessageID()).toBe("user")
      expect([...projection.messageRowIndex()]).toEqual([
        ["user", 0],
        ["pending", 3],
      ])
      expect([...projection.messageLastRowIndex()]).toEqual([
        ["user", 2],
        ["pending", 4],
      ])

      setState("pending", new Set())
      verify([...accepted, ...steer])
      expect(projection.activeMessageID()).toBe("pending")
      expect([...projection.messageRowIndex()]).toEqual([
        ["user", 0],
        ["pending", 2],
      ])
      expect([...projection.messageLastRowIndex()]).toEqual([
        ["user", 1],
        ["pending", 3],
      ])

      setState({
        messages: [assistant("new-session", [{ type: "text", text: "New session" }])],
        status: { type: "idle" },
      })
      verify(["assistant-part:part:part:new-session:new-session:text:0"])
      expect(projection.activeMessageID()).toBe("new-session")
      expect([...projection.messageByID().keys()]).toEqual(["new-session"])
      expect([...projection.messageRowIndex()]).toEqual([["new-session", 0]])
      dispose()
    })
  })

  test("updates read grouping when the detail setting changes or a read loads instructions", () => {
    const read = (id: string, path: string): SessionMessageAssistantTool => ({
      id,
      name: "read",
      type: "tool",
      state: { status: "completed", input: { path }, content: [{ type: "text", text: "contents" }], metadata: {} },
      time: { created: 2, completed: 3 },
    })

    createRoot((dispose) => {
      const [state, setState] = createStore<{ messages: SessionMessageInfo[]; preset: "compact" | "everything" }>({
        messages: [prompt, assistant("answer", [read("source", "src/a.ts"), read("instructions", "src/AGENTS.md")])],
        preset: "compact",
      })
      const projection = createTimelineProjection({
        sessionMessages: () => state.messages,
        status: () => ({ type: "idle" }),
        timelineDetail: () => (state.preset === "compact" ? compact : timelinePresets[0].value),
      })
      const groups = () =>
        projection.rows().flatMap((row) => {
          if (row._tag !== "AssistantPart") return []
          const refs = row.group.type === "part" ? [row.group.ref] : row.group.refs
          return [[row.group.type, ...refs.map((ref) => ref.partID)]]
        })

      expect(groups()).toEqual([["context", "source", "instructions"]])
      setState("preset", "everything")
      expect(groups()).toEqual([["read", "source", "instructions"]])

      setState(
        "messages",
        1,
        produce((message) => {
          if (message.type !== "assistant") return
          const tool = message.content[1]
          if (tool.type === "tool" && tool.state.status === "completed") {
            tool.state.metadata = { loaded: ["src/AGENTS.md"] }
          }
        }),
      )
      expect(groups()).toEqual([
        ["read", "source"],
        ["part", "instructions"],
      ])
      dispose()
    })
  })

  test("drops a live thought that ends without text in one update", () => {
    createRoot((dispose) => {
      const [state, setState] = createStore<{ messages: SessionMessageInfo[] }>({ messages: [prompt] })
      const projection = createTimelineProjection({
        sessionMessages: () => state.messages,
        status: () => ({ type: "busy" }),
        timelineDetail: () => compact,
      })
      const published: string[][] = []

      // Renderers read messages as well as rows; that makes the rows hear about a thought ending
      // before they hear about its resulting visibility change.
      createComputed(() => {
        projection.messageByID()
        published.push(projection.rows().map(TimelineRow.key))
      })

      setState("messages", 1, assistant("answer", []))
      setState(
        "messages",
        1,
        produce((message) => {
          if (message.type === "assistant") message.content.push({ type: "reasoning", text: "", time: { created: 2 } })
        }),
      )
      expect(published.at(-1)).toEqual(["user-message:user", "thinking:user"])
      published.length = 0

      // Some providers stream thinking with no readable text, so the thought ends as empty as it started.
      setState(
        "messages",
        1,
        produce((message) => {
          if (message.type === "assistant" && message.content[0].type === "reasoning")
            message.content[0].time = { created: 2, completed: 3 }
        }),
      )
      expect(published).toEqual([["user-message:user"]])
      dispose()
    })
  })
})

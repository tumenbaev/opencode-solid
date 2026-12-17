import { For, createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import type { SessionDocument } from "../document"
import type { SessionUserActions } from "../actions"
import { useData } from "../context"
import { timelinePresets, type TimelineDetail } from "./detail"
import { createTimelineProjection, TimelineRow } from "./projection"
import { createTimelineRowRenderer, type SessionUserPresentation } from "./row"

export type { SessionUserPresentation } from "./row"
export type ReasoningMode = "hidden" | "compact" | "full"

export type SessionTimelineProps = {
  document: SessionDocument
  presentation?: Record<string, SessionUserPresentation | undefined>
  actions?: SessionUserActions
  reasoningMode?: ReasoningMode
  shellToolDefaultOpen?: boolean
  editToolDefaultOpen?: boolean
  timelineDetail?: TimelineDetail
  turnDiffs?: boolean
  flattenCodeMode?: boolean
  class?: string
}

export function SessionTimeline(props: SessionTimelineProps) {
  const data = useData()

  const timelineDetail = createMemo<TimelineDetail>(
    () =>
      props.timelineDetail ?? {
        ...timelinePresets[0].value,
        shell: { placement: "separate", details: props.shellToolDefaultOpen ? "expanded" : "collapsed" },
        edit: { placement: "separate", details: props.editToolDefaultOpen ? "expanded" : "collapsed" },
        thinking: {
          placement: props.reasoningMode === "hidden" ? "hidden" : "separate",
          details: props.reasoningMode === "full" ? "expanded" : "collapsed",
        },
      },
  )
  const flattenCodeMode = () => props.flattenCodeMode ?? false
  const projection = createTimelineProjection({
    sessionMessages: () => props.document.messages,
    status: () => props.document.status,
    timelineDetail,
    flattenCodeMode,
    turnDiffs: () => props.turnDiffs ?? false,
    scriptDiffs: () => data.flag("full_codemode"),
  })

  const [toolOpen, setToolOpen] = createStore<Record<string, boolean | undefined>>({})

  const renderer = createTimelineRowRenderer({
    sessionID: () => props.document.sessionID,
    status: () => props.document.status,
    projection,
    presentation: (message) => props.presentation?.[message.id],
    actions: props.actions,
    timelineDetail,
    flattenCodeMode,
    disclosure: {
      value: (key) => toolOpen[key],
      set: (key, open) => setToolOpen(key, open),
    },
  })

  const rowKeys = createMemo(() => projection.rows().map(TimelineRow.key))

  function Row(props: { rowKey: string }) {
    const initial = projection.rowByKey().get(props.rowKey)!
    const row = createMemo(() => projection.rowByKey().get(props.rowKey) ?? initial)

    return <renderer.Row row={row} />
  }

  return (
    <div data-component="session-timeline" class={props.class}>
      <For each={rowKeys()}>{(rowKey) => <Row rowKey={rowKey} />}</For>
    </div>
  )
}

import type {
  ModelRef,
  SessionMessageAssistant,
  SessionMessageIdle,
  SessionMessageInfo,
  SessionMessageShell,
  SessionMessageUser,
  SessionStatus,
} from "@opencode/client/promise"
import { Effect, Option, Predicate, Schema } from "effect"
import { createComputed, createMemo, createSignal, mapArray, untrack, type Accessor } from "solid-js"
import { turnCommentary } from "./commentary"
import { timelineNoticeRequired, type TimelineDetail } from "./detail"
import { TimelineRow, type PartGroup, type PartRef } from "./timeline-row"
import {
  IDLE_TURN_PHASE,
  isInterruptedError,
  sameTurnPhase,
  transitionTurnPhase,
  viewTurnPhase,
  type TurnPhase,
  type TurnPhaseEvent,
} from "./turn-phase-machine"
import { errorInfo } from "./errors"
import { launchOf, placeFactOf, type PlaceFact } from "./facts"
import {
  hidesActivity,
  placeNotice,
  placer,
  placeScriptChange,
  scriptChangeItems,
  type Place,
  type PlaceFactOf,
} from "./place"
import {
  executeFlattenedSignature,
  flattenExecuteParts,
  resolveExecutePart,
  type FlattenedExecuteResult,
} from "./codemode"
import { noticeEvent, workKey, type TimelineEvent } from "./events"
import { echoesUserShell, liveThinkingShows, movedInPlace, textShows } from "./rules"

type Notice = Exclude<SessionMessageInfo, { type: "user" | "assistant" | "shell" | "idle" }>

type FailedIdle = SessionMessageIdle & {
  outcome: "failed"
  error: NonNullable<SessionMessageIdle["error"]>
}

type Entry =
  | { type: "assistant"; message: SessionMessageAssistant; parts: ReturnType<typeof contentEntries>; run: number }
  | { type: "notice"; message: Notice }
  | { type: "idle"; message: FailedIdle }
  | { type: "diff"; message: SessionMessageIdle; from: string; files: string[] }

type Turn = {
  id: string
  prompt?: SessionMessageUser | SessionMessageShell
  entries: Entry[]
}

type Content = SessionMessageAssistant["content"][number]
type Tool = Extract<Content, { type: "tool" }>

type GroupRow = Extract<TimelineRow.TimelineRow, { _tag: "AssistantPart" }>

type PriorGroup = { index: number; row: GroupRow }

/** Everything the projection reads to build the timeline's rows. */
type Input = {
  messages: SessionMessageInfo[]
  messageByID: ReadonlyMap<string, SessionMessageInfo>
  contentOf: (ref: PartRef) => Content | undefined
  entries: (message: SessionMessageAssistant) => ReturnType<typeof contentEntries>
  status: SessionStatus
  detail: TimelineDetail
  pendingInputIDs?: ReadonlySet<string>
  queuedCompactionIDs: readonly string[]
  turnDiffs: boolean
  /** Whether a part shows. Text and thoughts are read through signals, so a streamed delta does not rebuild the rows. */
  shows: (content: Content) => boolean
  /** Where a part shows, each call placed once per build. */
  place: (content: Content, commentary?: boolean) => Place
  /** What placing a call reads, through a signal per call. */
  factOf: PlaceFactOf
  /** Flattens a Code Mode execute tool part into normal timeline parts when 1..K calls are present. */
  flatten: (tool: Extract<Content, { type: "tool" }>) => FlattenedExecuteResult
}

// A field of the wrong type decodes as absent, so one bad field does not discard its neighbours.
function lenient<S extends Schema.Top>(schema: S) {
  return Schema.optionalKey(schema.pipe(Schema.catchDecoding(() => Effect.succeedNone)))
}

const decodeLocalAgent = Schema.decodeUnknownOption(Schema.Struct({ agent: Schema.String }))

const decodeLocalModel = Schema.decodeUnknownOption(
  Schema.Struct({
    model: Schema.Struct({
      id: lenient(Schema.String),
      modelID: lenient(Schema.String),
      providerID: Schema.String,
      variant: lenient(Schema.String),
    }),
  }),
)

/** Reactive rows and indexes shared by scrolling, search, and the row renderer. */
export function createTimelineProjection(input: {
  sessionMessages: Accessor<SessionMessageInfo[]>
  status: Accessor<SessionStatus>
  timelineDetail: Accessor<TimelineDetail>
  pendingInputIDs?: Accessor<ReadonlySet<string>>
  queuedCompactionIDs?: Accessor<readonly string[]>
  /** Summarize each finished turn's changed files after it. */
  turnDiffs?: Accessor<boolean>
  /**
   * The server's `full_codemode` flag, off when left out: with it, each script is one Execute block whose changes show
   * and count (unless `flattenCodeMode` is on); without it, scripts flatten into their calls and their changes neither
   * show nor count.
   */
  scriptDiffs?: Accessor<boolean>
  /**
   * Flatten Code Mode `execute` scripts into native timeline rows even when `full_codemode` (`scriptDiffs`) is on,
   * while keeping script file diff cards and edit deduplication active.
   */
  flattenCodeMode?: Accessor<boolean>
}) {
  const scriptDiffs = () => input.scriptDiffs?.() ?? false
  const flattenCodeMode = () => input.flattenCodeMode?.() ?? false
  const executeBlock = () => scriptDiffs() && !flattenCodeMode()

  const sessionMessageByID = createMemo(
    () => new Map(input.sessionMessages().map((message) => [message.id, message] as const)),
  )

  const userContextByID = createMemo(() => indexUserContext(input.sessionMessages()))
  const assistantMessagesByParent = createMemo(() => indexAssistantMessages(input.sessionMessages()))

  // Key the part list by message, not its position: prepending history shifts every
  // index but must not read the contents of every message through the store again.
  const byMessage = mapArray(input.sessionMessages, (message) =>
    createMemo(() => (message.type === "assistant" ? ([message, contentEntries(message)] as const) : undefined)),
  )
  const parts = createMemo(() => {
    const entries = new Map<SessionMessageAssistant, ReturnType<typeof contentEntries>>()
    const text: Exclude<Content, Tool>[] = []
    const tools: Tool[] = []
    const scripts: Tool[] = []
    for (const read of byMessage()) {
      const item = read()
      if (!item) continue
      entries.set(item[0], item[1])
      for (const { content } of item[1]) {
        if (content.type !== "tool") text.push(content)
        else {
          tools.push(content)
          if (content.name === "execute") scripts.push(content)
        }
      }
    }
    return { entries, text, tools, scripts }
  })

  // Whole-transcript layout passes share the projection's part lists, including when a
  // group contains references to generated Code Mode calls rather than original parts.
  const contentOf = (ref: PartRef) => {
    const message = sessionMessageByID().get(ref.messageID)
    if (message?.type !== "assistant") return
    const entries = parts().entries.get(message)!
    return (
      entries.find((entry) => entry.id === ref.partID)?.content ??
      resolveExecutePart(
        entries.map((entry) => entry.content),
        ref.partID,
      )
    )
  }

  // Row structure depends on the empty/non-empty boundary, not each text delta.
  // Keep the original content objects so row renderers still read live text.
  const textParts = mapArray(
    () => parts().text,
    (content) => {
      // A memo here went stale on every streamed delta, which marked the projection below pending; Solid then
      // re-checked each of its thousands of sources to find nothing changed. A signal set from a computation
      // notifies only when visibility actually flips.
      const [visible, setVisible] = createSignal(false)
      createComputed(() => setVisible(textShows(content)))

      // The signal only says when visibility flips, one computation after the write that flipped it. Rows built from
      // its value in between list a part that no longer shows, so the value comes from the part itself.
      return [content, () => (visible(), untrack(() => textShows(content)))] as const
    },
  )

  const textVisible = createMemo(() => new Map<Content, Accessor<boolean>>(textParts()))
  const factOf = placeFacts(() => parts().tools, scriptDiffs)

  // Track each execute part's flattening signature through a signal so progress that keeps the same flattened rows
  // (e.g. polling ×N increments or > K fan-out loops) never rebuilds the projection.
  const executeParts = mapArray(
    () => parts().scripts,
    (tool) => {
      const signatureOf = () => executeFlattenedSignature(tool, scriptDiffs(), executeBlock())
      const [signature, setSignature] = createSignal(untrack(signatureOf))
      createComputed(() => setSignature(signatureOf()))

      return [
        tool,
        () => (signature(), untrack(() => flattenExecuteParts(tool, scriptDiffs(), executeBlock()))),
      ] as const
    },
  )

  const executeByTool = createMemo(
    () => new Map<Extract<Content, { type: "tool" }>, Accessor<FlattenedExecuteResult>>(executeParts()),
  )

  const projection = createMemo(() => {
    const detail = input.timelineDetail()
    const place = placer(detail, factOf)
    const diffs = scriptDiffs()
    const block = executeBlock()

    const flatten = (tool: Extract<Content, { type: "tool" }>) =>
      executeByTool().get(tool)?.() ?? flattenExecuteParts(tool, diffs, block)

    const { entries } = parts()
    return constructRows({
      messages: input.sessionMessages(),
      messageByID: sessionMessageByID(),
      contentOf,
      entries: (message) => entries.get(message)!,
      status: input.status(),
      detail,
      pendingInputIDs: input.pendingInputIDs?.(),
      queuedCompactionIDs: input.queuedCompactionIDs?.() ?? [],
      turnDiffs: input.turnDiffs?.() ?? false,
      place,
      factOf,
      flatten,
      shows: (content) =>
        content.type === "tool"
          ? place(content).placement !== "hidden"
          : (content.type === "text" || detail.thinking.placement !== "hidden") && textVisible().get(content)!(),
    })
  })

  const activeMessageID = createMemo(() => projection().activeMessageID)

  // Rows read their turn's phase, so a recomputed projection that leaves every phase as it was notifies none of them.
  const turnPhaseByID = createMemo(() => projection().turnPhaseByID, undefined, {
    equals: (previous, next) =>
      previous.size === next.size &&
      [...next].every(([id, phase]) => {
        const prior = previous.get(id)

        return !!prior && sameTurnPhase(prior, phase)
      }),
  })

  const rows = createMemo((previous: TimelineRow.TimelineRow[] | undefined) =>
    reuseTimelineRows(previous, projection().rows),
  )

  const rowByKey = createMemo(() => new Map(rows().map((row) => [TimelineRow.key(row), row] as const)))

  const messageRowIndex = createMemo(() => {
    const result = new Map<string, number>()
    rows().forEach((row, index) => {
      if (result.has(row.userMessageID)) return
      result.set(row.userMessageID, index)
    })

    return result
  })

  const messageLastRowIndex = createMemo(() => {
    const result = new Map<string, number>()
    rows().forEach((row, index) => result.set(row.userMessageID, index))

    return result
  })

  return {
    activeMessageID,
    turnPhaseByID,
    assistantMessagesByParent,
    contentOf,
    messageByID: sessionMessageByID,
    messageRowIndex,
    messageLastRowIndex,
    rowByKey,
    rows,
    userContextByID,
  }
}

/**
 * How long a turn the user stopped worked: from its start, the user's message or else the agent's first step, to the end
 * of the step the user stopped. A stopped step may not record its end, so its parts' latest time stands in.
 */
export function workedDuration(user: SessionMessageUser | undefined, steps: readonly SessionMessageAssistant[]) {
  const start = user?.time.created ?? steps[0]?.time.created
  const stopped = steps.find((step) => isInterruptedError(step.error))

  if (start === undefined || !stopped) return undefined

  const end =
    stopped.time.completed ??
    Math.max(
      stopped.time.created,
      ...stopped.content.flatMap((content) =>
        content.type === "text" ? [] : [content.time?.completed ?? content.time?.created ?? stopped.time.created],
      ),
    )

  return Math.max(0, end - start)
}

/** A part of an assistant message by its ID: a tool's own ID, a flattened execute call, or `<message>:<text|reasoning>:<n>`. */
export function resolveContent(message: SessionMessageInfo | undefined, partID: string): Content | undefined {
  if (message?.type !== "assistant") return undefined

  return (
    contentEntries(message).find((entry) => entry.id === partID)?.content ?? resolveExecutePart(message.content, partID)
  )
}

export function contentEntries(message: SessionMessageAssistant) {
  const ordinals = { text: 0, reasoning: 0 }

  return message.content.map((content) => ({
    id: content.type === "tool" ? content.id : `${message.id}:${content.type}:${ordinals[content.type]++}`,
    content,
  }))
}

function constructRows(input: Input) {
  const { turns, leading, openRun } = constructTurns(input)

  const activeMessageID =
    turns.findLast(
      (turn) => !input.pendingInputIDs?.has(turn.id) || turn.entries.some((entry) => entry.type === "idle"),
    )?.id ?? turns.at(-1)?.id

  // The thought the model is writing stands at the end of the turn in place of the status line, wherever thinking
  // shows. Once finished, it settles where the setting puts thoughts.
  const showThinking = liveThinkingShows(input.detail)

  const turnPhaseByID = new Map(
    turns.map(
      (turn) => [turn.id, turnPhase(turn.entries, turn.id === activeMessageID, input.status, showThinking)] as const,
    ),
  )

  const phaseOf = (turn: Turn) => turnPhaseByID.get(turn.id) ?? IDLE_TURN_PHASE

  const commentary = new Set(
    input.detail.commentary.placement !== "separate"
      ? turns.flatMap((turn) =>
          turnCommentary(
            turn.entries.filter((entry) => entry.type === "assistant"),
            openRun,
            viewTurnPhase(phaseOf(turn)).settled,
            input.shows,
          ),
        )
      : [],
  )

  const visible = (content: Content) =>
    !(commentary.has(content) && input.place(content, true).placement === "hidden") && input.shows(content)

  const rows: TimelineRow.TimelineRow[] = leading
    .filter((message) => noticeShows(message, input.detail))
    .map((message) => new TimelineRow.Notice({ userMessageID: turns[0]?.id ?? message.id, messageID: message.id }))
  const leadingCount = rows.length

  for (const turn of turns) {
    // A suppressed prompt can still have visible work, even just the changes from a hidden script.
    const items = turnRows(turn, phaseOf(turn), input, visible, commentary)

    if (!items.length) continue

    // Leading notices join older history when it loads, so a user-started turn after them needs its own gap.
    if (rows.length > leadingCount || (leadingCount > 0 && turn.prompt))
      rows.push(new TimelineRow.TurnGap({ userMessageID: turn.id }))

    for (const row of items) rows.push(row)
  }

  // Like the TUI, a queued compaction waits after the active turn and ahead of every steer still waiting for delivery.
  // Notices waiting for delivery are already in the active turn, since they report what happened.
  const pendingAt = rows.findIndex((row) => input.pendingInputIDs?.has(row.userMessageID))

  rows.splice(
    pendingAt < 0 ? rows.length : pendingAt,
    0,
    // Live status ends the turn, so it stays above the input the user steered in, which waits for the agent to reply.
    ...(input.status.type !== "idle" && activeMessageID && (pendingAt >= 0 || input.queuedCompactionIDs.length > 0)
      ? [new TimelineRow.Activity({ userMessageID: activeMessageID })]
      : []),
    ...input.queuedCompactionIDs.map(
      (inboxID) => new TimelineRow.CompactionQueued({ userMessageID: activeMessageID ?? inboxID, inboxID }),
    ),
  )

  const messageByID = input.messageByID

  return {
    activeMessageID,
    turnPhaseByID,
    rows: pairSwitches(groupNotices(rows, input.detail, messageByID, input.contentOf), messageByID),
  }
}

// Everything since the last idle marker is one turn, including prompts steered in meanwhile. Notices before the first
// turn have none to join, so they lead.
function constructTurns(input: Input) {
  const userShellIDs = new Set(input.messages.flatMap((message) => (message.type === "shell" ? [message.shellID] : [])))
  const turns: Turn[] = []
  const leading: Notice[] = []
  const seenUsers = new Set<string>()
  let current: Turn | undefined
  let openRun = 0
  let execution: { opener: string; turn: Turn; files: Set<string> } | undefined

  const appendIdle = (message: SessionMessageIdle) => {
    if (!isFailedIdle(message)) return
    const last = current?.entries.at(-1)

    if (
      last?.type === "notice" &&
      last.message.type === "compaction" &&
      last.message.status === "failed" &&
      !isInterruptedError(last.message.error)
    )
      return

    const lastStep = current?.entries.findLast((entry) => entry.type === "assistant" || entry.type === "idle")

    if (lastStep?.type === "assistant" && lastStep.message.error && !isInterruptedError(lastStep.message.error)) return

    if (current && current.prompt?.type !== "shell") {
      current.entries.push({ type: "idle", message })

      return
    }

    const turn: Turn = { id: message.id, entries: [{ type: "idle", message }] }
    turns.push(turn)
    current = turn
  }

  input.messages.forEach((message) => {
    if ((echoesUserShell(message, userShellIDs) || movedInPlace(message)) && message.contextReplacement === undefined)
      return

    if (isNotice(message)) {
      // A notice still waiting for delivery, such as a subagent reporting back, already happened, so it joins the
      // working turn above the status line, even when input the user steered in meanwhile waits below it.
      const turn = input.pendingInputIDs?.has(message.id) ? (execution?.turn ?? current) : current

      if (turn) turn.entries.push({ type: "notice", message })
      else leading.push(message)

      return
    }

    if (message.type === "user" || message.type === "shell") {
      if (message.type === "user") {
        if (seenUsers.has(message.id)) return
        seenUsers.add(message.id)
      }

      const turn: Turn = { id: message.id, prompt: message, entries: [] }
      turns.push(turn)
      current = turn

      // Undelivered input has not joined the turn yet.
      if (message.type === "user" && !input.pendingInputIDs?.has(message.id))
        execution = { opener: execution?.opener ?? message.id, turn, files: execution?.files ?? new Set() }

      return
    }

    if (message.type === "idle") {
      appendIdle(message)
      openRun++

      // The summary follows the turn's last prompt, after any failure the marker reports.
      // Sorted like the diff route's git order, so the list keeps its order when the diffs arrive.
      if (input.turnDiffs && execution?.files.size)
        execution.turn.entries.push({
          type: "diff",
          message,
          from: execution.opener,
          files: [...execution.files].sort(),
        })
      execution = undefined

      return
    }

    if (message.type !== "assistant") return
    message.snapshot?.files?.forEach((file) => execution?.files.add(file))

    const step: Entry = { type: "assistant", message, parts: input.entries(message), run: openRun }
    if (current && current.prompt?.type !== "shell") {
      current.entries.push(step)

      return
    }

    const turn: Turn = { id: message.id, entries: [step] }
    turns.push(turn)
    current = turn
  })

  return { turns, leading, openRun }
}

function turnInputRow(message: SessionMessageUser | SessionMessageShell) {
  const userMessageID = message.id

  if (message.contextReplacement !== undefined)
    return message.contextReplacement ? new TimelineRow.Notice({ userMessageID, messageID: userMessageID }) : undefined

  return message.type === "user"
    ? new TimelineRow.UserMessage({ userMessageID })
    : new TimelineRow.Shell({ userMessageID, messageID: userMessageID })
}

function noticeShows(message: Notice, detail: TimelineDetail) {
  return message.contextReplacement !== undefined
    ? message.contextReplacement.length > 0
    : placeNotice(message, detail) !== "hidden"
}

function turnRows(
  turn: Turn,
  phase: TurnPhase,
  { detail, place, flatten, factOf }: Input,
  isVisible: (content: Content) => boolean,
  commentary: ReadonlySet<Content>,
) {
  const rows: TimelineRow.TimelineRow[] = []
  const lastStep = turn.entries.findLast((entry) => entry.type === "assistant" || entry.type === "idle")
  const view = viewTurnPhase(phase)
  const thinking = view.streamingReasoningRef
  const lastAssistantEntry = turn.entries.findLastIndex((entry) => entry.type === "assistant")
  const lastAssistant = turn.entries[lastAssistantEntry]

  const quietTail = turn.entries
    .slice(lastAssistantEntry + 1)
    .every((entry) => entry.type === "notice" && !noticeShows(entry.message, detail))

  const prompt = turn.prompt && turnInputRow(turn.prompt)

  if (prompt) rows.push(prompt)

  // An assistant message can produce several rows because its content parts are rendered separately. Notices end a
  // segment so none of those rows cross it.
  type Step = Extract<Entry, { type: "assistant" }>
  const appendAssistantSegment = (messages: Step[]) => {
    if (!messages.length) return
    const visibleRefs = messages.flatMap(({ message, parts }, messageIndex) =>
      parts.flatMap((entry) => {
        if (entry.content.type === "tool" && entry.content.name === "execute") {
          const flat = flatten(entry.content)

          if (flat.flattened) {
            const visibleParts = flat.parts.flatMap((part) =>
              isVisible(part.content)
                ? [{ messageID: message.id, messageIndex, partID: part.partID, content: part.content, script: false }]
                : [],
            )

            const calls = visibleParts.filter((part) => !part.partID.endsWith(":error"))

            const errors = visibleParts.filter((part) => part.partID.endsWith(":error"))

            return [...calls, ...scriptChangeItems(message.id, messageIndex, entry.content, detail, factOf), ...errors]
          }
        }

        return [
          ...(isVisible(entry.content) && !(thinking?.messageID === message.id && thinking.partID === entry.id)
            ? [{ messageID: message.id, messageIndex, partID: entry.id, content: entry.content, script: false }]
            : []),
          // A script's changes follow it, placed by the Edits setting even where the script itself hides.
          ...scriptChangeItems(message.id, messageIndex, entry.content, detail, factOf),
        ]
      }),
    )

    // While the turn runs, the thoughts it ends on read as Thinking until something else shows, since the model may
    // think again in its next step. A notice after them ends the run.
    const tail = messages.at(-1) === lastAssistant && view.live ? trailingThoughts(visibleRefs) : []
    const live = thinking ?? (quietTail ? tail.at(-1) : undefined)
    const settled = !live ? [] : thinking ? tail : tail.slice(0, -1)
    const refs = live ? visibleRefs.slice(0, visibleRefs.length - tail.length) : visibleRefs

    const interruptedAt = messages.findIndex(({ message }) => isInterruptedError(message.error))
    const before = interruptedAt < 0 ? refs : refs.filter((ref) => ref.messageIndex <= interruptedAt)
    const after = interruptedAt < 0 ? [] : refs.filter((ref) => ref.messageIndex > interruptedAt)

    const appendGroups = (items: typeof refs) => {
      for (const group of groupContent(items, place, commentary, detail))
        rows.push(new TimelineRow.AssistantPart({ userMessageID: turn.id, group }))
    }

    appendGroups(before)

    // The user stopped the turn, so the timeline confirms it whatever the setting. Where the setting hides all of the
    // agent's activity, the work stopped first says how long it ran.
    if (interruptedAt >= 0) {
      if (hidesActivity(detail) && !rows.some((row) => Predicate.isTagged(row, "Worked")))
        rows.push(new TimelineRow.Worked({ userMessageID: turn.id }))
      rows.push(new TimelineRow.TurnDivider({ userMessageID: turn.id }))
      appendGroups(after)
    }

    if (messages.at(-1) !== lastAssistant) return

    // The live thought closes its own step, so notices that arrive meanwhile follow it.
    if (live)
      rows.push(
        new TimelineRow.Thinking({
          userMessageID: turn.id,
          ref: live,
          before: settled.map((ref) => ({ messageID: ref.messageID, partID: ref.partID })),
        }),
      )

    if (lastStep?.type !== "assistant") return

    if (view.retry)
      rows.push(
        new TimelineRow.Retry({
          userMessageID: turn.id,
          attempt: view.retry.attempt,
          message: view.retry.message,
          next: view.retry.next,
        }),
      )

    if (view.error) rows.push(new TimelineRow.Error({ userMessageID: turn.id, ...view.error }))
  }

  let assistantSegment: Step[] = []
  turn.entries.forEach((entry) => {
    switch (entry.type) {
      case "assistant":
        assistantSegment.push(entry)

        return
      case "idle":
        appendAssistantSegment(assistantSegment)
        assistantSegment = []

        if (entry === lastStep && view.error)
          rows.push(new TimelineRow.Error({ userMessageID: turn.id, ...view.error }))

        return
      case "diff":
        appendAssistantSegment(assistantSegment)
        assistantSegment = []
        rows.push(
          new TimelineRow.TurnDiff({
            userMessageID: turn.id,
            messageID: entry.message.id,
            from: entry.from,
            files: entry.files,
          }),
        )

        return
      case "notice":
        if (!noticeShows(entry.message, detail)) return
        appendAssistantSegment(assistantSegment)
        assistantSegment = []
        rows.push(new TimelineRow.Notice({ userMessageID: turn.id, messageID: entry.message.id }))
    }
  })
  appendAssistantSegment(assistantSegment)

  return rows
}

// The thoughts a list of parts ends on, oldest first.
function trailingThoughts<T extends { content: Content; script: boolean }>(refs: T[]) {
  const start = refs.findLastIndex((ref) => ref.script || ref.content.type !== "reasoning") + 1

  return refs.slice(start)
}

// Each step replaces the phase the steps before it left, so the turn ends in the phase of its last step.
function turnPhase(entries: Entry[], active: boolean, status: SessionStatus, showThinking: boolean) {
  return entries.reduce(
    (phase, entry) => {
      if (entry.type === "idle")
        return transitionTurnPhase(phase, { type: "idle.failed", error: errorInfo(entry.message) })

      if (entry.type !== "assistant") return phase

      return transitionTurnPhase(phase, stepEvent(entry, active, status, showThinking))
    },
    transitionTurnPhase(IDLE_TURN_PHASE, { type: "started", live: active && status.type !== "idle" }),
  )
}

function stepEvent(
  { message, parts }: Extract<Entry, { type: "assistant" }>,
  active: boolean,
  status: SessionStatus,
  showThinking: boolean,
): TurnPhaseEvent {
  const last = active && showThinking && message.time.completed === undefined ? parts.at(-1) : undefined

  return {
    type: "step",
    active,
    session: status.type,
    streamingReasoningRef:
      last?.content.type === "reasoning" && last.content.time?.completed === undefined
        ? { messageID: message.id, partID: last.id }
        : undefined,
    retry: message.retry
      ? { attempt: message.retry.attempt, message: message.retry.error.message, next: message.retry.at }
      : undefined,
    error: !message.error
      ? undefined
      : isInterruptedError(message.error)
        ? { interrupted: true }
        : { interrupted: false, info: errorInfo(message) },
  }
}

// A replacement is a standalone Markdown notice, not the switch or activity the original record reported.
function originalNotice(row: TimelineRow.TimelineRow, messageByID: ReadonlyMap<string, SessionMessageInfo>) {
  const message = Predicate.isTagged(row, "Notice") ? messageByID.get(row.messageID) : undefined

  return message?.contextReplacement === undefined ? message : undefined
}

// Switches before one prompt, with nothing between, draw as one separator for the agent and the model, and one for a
// move. Only the last switch of each kind runs, and a kind switched back to where the run started draws nothing.
function pairSwitches(rows: TimelineRow.TimelineRow[], messageByID: ReadonlyMap<string, SessionMessageInfo>) {
  const switchOf = (row: TimelineRow.TimelineRow) => {
    const message = originalNotice(row, messageByID)

    return message?.type === "agent-switched" ||
      message?.type === "model-switched" ||
      message?.type === "location-switched"
      ? message
      : undefined
  }

  const entries = rows.reduce<(TimelineRow.TimelineRow | SwitchRun)[]>((result, row) => {
    const value = switchOf(row)

    const run = result.at(-1)

    if (value && run && "switches" in run && run.userMessageID === row.userMessageID) {
      run.switches.push(value)

      return result
    }

    result.push(value ? { userMessageID: row.userMessageID, switches: [value] } : row)

    return result
  }, [])

  return entries.flatMap((entry) => ("switches" in entry ? switchRows(entry) : [entry]))
}

type Switch = Extract<SessionMessageInfo, { type: "agent-switched" | "model-switched" | "location-switched" }>

type SwitchRun = { userMessageID: string; switches: Switch[] }

function switchRows(run: SwitchRun) {
  const agent = netSwitch(
    run.switches.filter((message) => message.type === "agent-switched"),
    (first, last) => first.previous === last.agent,
  )

  const model = netSwitch(
    run.switches.filter((message) => message.type === "model-switched"),
    (first, last) =>
      first.previous?.providerID === last.model.providerID &&
      first.previous.id === last.model.id &&
      first.previous.variant === last.model.variant,
  )

  const location = netSwitch(
    run.switches.filter((message) => message.type === "location-switched"),
    (first, last) => first.previous?.location.directory === last.location.directory,
  )

  const moved = location
    ? [new TimelineRow.Notice({ userMessageID: run.userMessageID, messageID: location.last.id })]
    : []

  const first = (message: Switch | undefined) => (message ? run.switches.indexOf(message) : run.switches.length)

  // Keyed by whichever of the two came first, so the row keeps its place as later switches arrive.
  const kinds = [agent, model].filter(Predicate.isNotUndefined).toSorted((a, b) => first(a.first) - first(b.first))

  const chose = kinds[0]
    ? [
        new TimelineRow.Notice({
          userMessageID: run.userMessageID,
          messageID: kinds[0].last.id,
          alongside: kinds[1]?.last.id,
          from: model && model.first !== model.last ? model.first.id : undefined,
        }),
      ]
    : []

  return first(location?.first) < Math.min(first(agent?.first), first(model?.first))
    ? [...moved, ...chose]
    : [...chose, ...moved]
}

// The first and last switch of one kind, unless the last one returns to where the first started.
function netSwitch<T>(switches: T[], unchanged: (first: T, last: T) => boolean) {
  const first = switches.at(0)

  const last = switches.at(-1)

  if (!first || !last || (switches.length > 1 && unchanged(first, last))) return undefined

  return { first, last }
}

function isFailedIdle(message: SessionMessageInfo): message is FailedIdle {
  return message.type === "idle" && message.outcome === "failed" && !!message.error
}

/**
 * Grouped notices join the activity group, shell reports can share an events row, and each subagent report keeps
 * its own place in the timeline.
 */
function groupNotices(
  rows: TimelineRow.TimelineRow[],
  detail: TimelineDetail,
  messageByID: ReadonlyMap<string, SessionMessageInfo>,
  contentOf: Input["contentOf"],
) {
  return rows.reduce<TimelineRow.TimelineRow[]>((result, row) => {
    const previous = result.at(-1)
    const message = originalNotice(row, messageByID)
    const event = message && noticeEvent(message)

    // Work that reports back right after the activity group that started it, with nothing between, finishes there.
    if (
      message &&
      event?.kind === "shell" &&
      !event.failed &&
      Predicate.isTagged(previous, "AssistantPart") &&
      previous.group.type === "context" &&
      previous.userMessageID === row.userMessageID &&
      launches(previous.group, event, contentOf)
    ) {
      result[result.length - 1] = new TimelineRow.AssistantPart({
        ...previous,
        group: { ...previous.group, refs: [...previous.group.refs, { messageID: message.id, partID: message.id }] },
      })

      return result
    }

    const type = message ? noticeGroup(detail, message, event) : undefined

    const current =
      Predicate.isTagged(row, "Notice") && type
        ? new TimelineRow.AssistantPart({
            userMessageID: row.userMessageID,
            group: {
              type,
              key: `${type === "context" ? "message" : "events"}:${row.messageID}`,
              refs: [{ messageID: row.messageID, partID: row.messageID }],
            },
          })
        : row

    if (
      Predicate.isTagged(previous, "AssistantPart") &&
      Predicate.isTagged(current, "AssistantPart") &&
      previous.userMessageID === current.userMessageID &&
      previous.group.type !== "part" &&
      current.group.type !== "part" &&
      joins(previous.group, current.group, contentOf)
    ) {
      result[result.length - 1] = new TimelineRow.AssistantPart({
        ...previous,
        group: { ...previous.group, refs: [...previous.group.refs, ...current.group.refs] },
      })

      return result
    }

    result.push(current)

    return result
  }, [])
}

// Activity groups next to each other read as one, except that notices never join a run of thoughts: the thoughts stay
// thought rows, and the notices a row of their own. Notices reporting back join each other, never the calls that
// started the work, which count separately.
function joins(
  previous: Exclude<PartGroup, { type: "part" }>,
  current: Exclude<PartGroup, { type: "part" }>,
  contentOf: Input["contentOf"],
) {
  const notices = (group: Exclude<PartGroup, { type: "part" }>) =>
    group.refs.every((ref) => ref.messageID === ref.partID)

  const thoughts = (group: Exclude<PartGroup, { type: "part" }>) =>
    group.refs.every((ref) => contentOf(ref)?.type === "reasoning")

  if (previous.type === "context" && current.type === "context")
    return !((notices(previous) && thoughts(current)) || (thoughts(previous) && notices(current)))

  return previous.type === "events" && current.type === "events" && notices(previous) && notices(current)
}

// Whether an activity group started the work an event is about.
function launches(group: Exclude<PartGroup, { type: "part" }>, event: TimelineEvent, contentOf: Input["contentOf"]) {
  const key = workKey(event)

  return (
    key !== undefined &&
    group.refs.some((ref) => {
      const content = contentOf(ref)

      return content?.type === "tool" && launchOf(content)?.key === key
    })
  )
}

function noticeGroup(detail: TimelineDetail, message: SessionMessageInfo, event?: TimelineEvent) {
  if (event) return event.kind === "subagent" ? ("subagent" as const) : ("events" as const)

  return placeNotice(message, detail) === "grouped" ? ("context" as const) : undefined
}

export function reuseTimelineRows(previous: TimelineRow.TimelineRow[] | undefined, rows: TimelineRow.TimelineRow[]) {
  if (!previous?.length) return rows
  const byKey = new Map(previous.map((row) => [TimelineRow.key(row), row] as const))
  const groupByPart = new Map<string, PriorGroup>()
  previous.forEach((row, index) => {
    if (!Predicate.isTagged(row, "AssistantPart") || row.group.type === "part") return
    row.group.refs.forEach((ref) => groupByPart.set(groupPartKey(ref), { index, row }))
  })
  const reserved = new Map<string, number>()
  rows.forEach((row, index) => {
    if (!Predicate.isTagged(row, "AssistantPart") || row.group.type === "part") return
    const key = TimelineRow.key(row)

    if (byKey.has(key) && !reserved.has(key)) reserved.set(key, index)
  })
  const claimed = new Set<string>()

  const next = rows.map((input, index) => {
    const row = stabilizeGroupKey(groupByPart, reserved, input, index, claimed)
    const existing = byKey.get(TimelineRow.key(row))

    if (!existing) return row

    return TimelineRow.equals(existing, row) ? existing : row
  })

  if (previous.length === next.length && previous.every((row, index) => row === next[index])) return previous

  return next
}

type UserSelection = { agent: string; model: ModelRef }

/** The agent and model a user message's metadata names, when it names them. */
function localSelection(message: SessionMessageUser): Partial<UserSelection> {
  const localModel = Option.getOrUndefined(decodeLocalModel(message.metadata))?.model
  const localModelID = localModel?.id ?? localModel?.modelID

  return {
    agent: Option.getOrUndefined(decodeLocalAgent(message.metadata))?.agent,
    model:
      localModel && localModelID
        ? { id: localModelID, providerID: localModel.providerID, variant: localModel.variant }
        : undefined,
  }
}

function indexUserContext(messages: SessionMessageInfo[]) {
  const result = new Map<string, UserSelection>()
  let agent = ""
  let model: ModelRef = { id: "", providerID: "" }
  let userID: string | undefined

  messages.forEach((message) => {
    if (message.type === "agent-switched") agent = message.agent

    if (message.type === "model-switched") model = message.model

    if (message.type === "user") {
      userID = message.id
      const local = localSelection(message)
      result.set(message.id, { agent: local.agent ?? agent, model: local.model ?? model })
    }

    if (message.type === "shell") userID = undefined

    if (message.type !== "assistant") return
    agent = message.agent
    model = message.model

    if (userID) result.set(userID, { agent, model })
  })

  return result
}

function indexAssistantMessages(messages: SessionMessageInfo[]) {
  const result = new Map<string, SessionMessageAssistant[]>()
  let userID: string | undefined

  messages.forEach((message) => {
    if (message.type === "user") userID = message.id

    if (message.type === "shell") userID = undefined

    if (message.type !== "assistant") return

    if (!userID) userID = message.id
    const existing = result.get(userID)

    if (existing) {
      existing.push(message)

      return
    }

    result.set(userID, [message])
  })

  return result
}

function stabilizeGroupKey(
  groupByPart: Map<string, PriorGroup>,
  reserved: Map<string, number>,
  row: TimelineRow.TimelineRow,
  rowIndex: number,
  claimed: Set<string>,
) {
  if (!Predicate.isTagged(row, "AssistantPart") || row.group.type === "part") return row

  const existing = row.group.refs.reduce<PriorGroup | undefined>((result, ref) => {
    const candidate = groupByPart.get(groupPartKey(ref))

    if (!candidate) return result
    const key = TimelineRow.key(candidate.row)

    if (claimed.has(key)) return result
    const owner = reserved.get(key)

    if (owner !== undefined && owner !== rowIndex) return result

    return !result || candidate.index < result.index ? candidate : result
  }, undefined)

  if (!existing) return row
  const key = TimelineRow.key(existing.row)
  claimed.add(key)

  if (row.group.key === existing.row.group.key) return row

  return new TimelineRow.AssistantPart({
    userMessageID: row.userMessageID,
    group: { ...row.group, key: existing.row.group.key },
  })
}

// Part refs are globally unique; keying by the turn would break reuse when a
// page-boundary turn regroups under its real user message after a history prepend.
function groupPartKey(ref: PartRef) {
  return `${ref.messageID}:${ref.partID}`
}

function groupContent(
  items: { messageID: string; partID: string; content: Content; script?: boolean }[],
  place: Input["place"],
  commentary: ReadonlySet<Content>,
  detail: TimelineDetail,
): PartGroup[] {
  const groups: PartGroup[] = []
  let adjacent: { type: "context" | "file" | "read" | "events" | "thought"; refs: PartRef[] } | undefined

  const flush = () => {
    const current = adjacent
    const first = current?.refs[0]

    if (!first) return
    adjacent = undefined

    // A thought alone keeps its own row; thoughts one after another read as one.
    if (current.type === "thought" && current.refs.length === 1) {
      groups.push({ type: "part", key: `part:${first.messageID}:${first.partID}`, ref: first })

      return
    }

    groups.push({
      type: current.type,
      key:
        current.type !== "context"
          ? `part:${first.messageID}:${first.partID}`
          : `context:${first.messageID}:${first.partID}`,
      refs: current.refs,
    })
  }

  const placed = items.map((item) =>
    item.script ? placeScriptChange(detail) : place(item.content, commentary.has(item.content)),
  )

  items.forEach((item, index) => {
    const group = placed[index]!.group
    const type = group !== "part" ? group : item.content.type === "reasoning" && !item.script ? "thought" : undefined

    if (type === "subagent") {
      flush()
      groups.push({
        type,
        key: `subagent:${item.messageID}:${item.partID}`,
        refs: [{ messageID: item.messageID, partID: item.partID }],
      })

      return
    }

    if (type) {
      if (adjacent?.type !== type) flush()
      adjacent ??= { type, refs: [] }
      adjacent.refs.push({ messageID: item.messageID, partID: item.partID })

      return
    }

    flush()
    groups.push({
      type: "part",
      key: `part:${item.messageID}:${item.partID}`,
      ref: { messageID: item.messageID, partID: item.partID },
    })
  })
  flush()

  return groups
}

function isNotice(message: SessionMessageInfo): message is Notice {
  if (message.type === "user" || message.type === "assistant" || message.type === "shell" || message.type === "idle")
    return false

  if (message.type !== "synthetic") return true

  if (message.contextReplacement !== undefined) return true

  return message.metadata?.source === "subagent" || !!message.description?.trim() || timelineNoticeRequired(message)
}

export { TimelineRow, type PartRef, type TurnPhase }

/**
 * Reads what placing each call needs through a signal per call. Streamed input and progress reports change a call many
 * times a second without moving it, and a signal notifies the rows only when what they read of it changes.
 */
function placeFacts(tools: Accessor<Tool[]>, scriptDiffs: Accessor<boolean>): PlaceFactOf {
  const parts = mapArray(tools, (tool) => {
    const [fact, setFact] = createSignal(
      untrack(() => placeFactOf(tool, tool.id, scriptDiffs())),
      { equals: samePlaceFact },
    )

    createComputed(() => setFact(placeFactOf(tool, tool.id, scriptDiffs())))

    // The signal only says when the fact changes, one computation after the write that changed it, so the value
    // comes from the part itself.
    return [tool, () => (fact(), untrack(() => placeFactOf(tool, tool.id, scriptDiffs())))] as const
  })

  const byTool = createMemo(() => new Map<Tool, Accessor<PlaceFact>>(parts()))

  return (tool) => byTool().get(tool)?.() ?? placeFactOf(tool, tool.id, scriptDiffs())
}

const placeFactKeys = [
  "name",
  "tool",
  "mode",
  "status",
  "failed",
  "stopped",
  "called",
  "groupedRead",
  "background",
  "changes",
] as const

function samePlaceFact(previous: PlaceFact, next: PlaceFact) {
  return placeFactKeys.every((key) => previous[key] === next[key])
}

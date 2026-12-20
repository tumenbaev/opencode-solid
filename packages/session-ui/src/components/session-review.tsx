import { Accordion } from "@opencode/ui/accordion"
import { Button } from "@opencode/ui/button"
import { Menu } from "@opencode/ui/menu"
import { SegmentedControl, SegmentedControlItem } from "@opencode/ui/segmented-control"
import { DiffChanges } from "@opencode/ui/diff-changes"
import { FileIcon } from "@opencode/ui/file-icon"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { StickyAccordionHeader } from "@opencode/ui/sticky-accordion-header"
import { Tooltip } from "@opencode/ui/tooltip"
import { useFileComponent } from "@opencode/ui/context/file"
import { useI18n } from "@opencode/ui/context/i18n"
import { getDirectory, getFilename } from "@opencode/util/path"
import { checksum } from "@opencode/util/encode"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
  type JSX,
} from "solid-js"
import { Predicate } from "effect"
import type { FileDiffInfo } from "@opencode/client/promise"
import type { PresentationFileContent, PresentationFileDiff } from "../file-presentation"
import { PreloadMultiFileDiffResult } from "@pierre/diffs/ssr"
import { areDiffTargetsEqual, type SelectedLineRange } from "@pierre/diffs"
import { Dynamic } from "solid-js/web"
import { mediaKindFromPath } from "../pierre/media"
import { createLineCommentController } from "./line-comment-annotations"
import {
  EMPTY_REVIEW_COMMENT_MODES,
  reviewFileCommentMode,
  transitionReviewCommentModes,
  type LineCommentEvent,
} from "./line-comment-machine"
import { createReviewFocusDriver } from "./review-focus-driver"
import { reviewFocusPinnedFile } from "./review-focus-machine"
import type { LineCommentEditorProps } from "./line-comment"
import { normalize } from "./session-diff"
import { currentDiff } from "./current-diff"
import { isCurrentSelection, selectionPreview, selectionSide } from "./review-selection"
import {
  createSessionReviewState,
  DISPOSED_SESSION_REVIEW_EVENT,
  MAX_DIFF_CHANGED_LINES,
  MEASURE_REQUESTED_EVENT,
  REVIEW_MOUNT_MARGIN,
  selectSessionReviewExpanded,
  selectSessionReviewFileBody,
  selectSessionReviewOpen,
  transitionSessionReview,
  type SessionReviewEvent,
  type SessionReviewState,
} from "./session-review-machine"

export type SessionReviewDiffStyle = "unified" | "split" | "current"

export type SessionReviewComment = {
  id: string
  file: string
  selection: SelectedLineRange
  comment: string
}

export type SessionReviewLineComment = {
  file: string
  selection: SelectedLineRange
  comment: string
  preview?: string
  send?: boolean
}

export type SessionReviewCommentUpdate = SessionReviewLineComment & {
  id: string
}

export type SessionReviewCommentDelete = {
  id: string
  file: string
}

export type SessionReviewCommentActions = {
  moreLabel: string
  editLabel: string
  deleteLabel: string
  saveLabel: string
}

export type SessionReviewFocus = { file: string; id: string }

type RawReviewDiff = (PresentationFileDiff | FileDiffInfo) & {
  preloaded?: PreloadMultiFileDiffResult<unknown, undefined>
}

type ReviewDiff = ((PresentationFileDiff & { file: string }) | FileDiffInfo) & {
  preloaded?: PreloadMultiFileDiffResult<unknown, undefined>
}

export interface SessionReviewProps {
  title?: JSX.Element
  empty?: JSX.Element
  split?: boolean
  diffStyle?: SessionReviewDiffStyle
  changeSummary?: boolean
  overflow?: "wrap" | "scroll"
  disableLineNumbers?: boolean
  onDiffStyleChange?: (diffStyle: SessionReviewDiffStyle) => void
  onToggleCurrent?: VoidFunction
  onDiffRendered?: VoidFunction
  onLineComment?: (comment: SessionReviewLineComment) => void
  onLineCommentUpdate?: (comment: SessionReviewCommentUpdate) => void
  onLineCommentDelete?: (comment: SessionReviewCommentDelete) => void
  lineCommentActions?: SessionReviewCommentActions
  comments?: SessionReviewComment[]
  focusedComment?: SessionReviewFocus | null
  onFocusedCommentChange?: (focus: SessionReviewFocus | null) => void
  focusedFile?: string
  open?: readonly string[]
  onOpenChange?: (open: string[]) => void
  scrollRef?: (el: HTMLDivElement) => void
  onScroll?: JSX.EventHandlerUnion<HTMLDivElement, Event>
  class?: string
  classList?: Record<string, boolean | undefined>
  classes?: { root?: string; header?: string; container?: string }
  actions?: JSX.Element
  diffs: RawReviewDiff[]
  onViewFile?: (file: string) => void
  readFile?: (path: string) => Promise<PresentationFileContent | undefined>
  lineCommentMention?: LineCommentEditorProps["mention"]
}

function ReviewCommentMenu(props: {
  labels: SessionReviewCommentActions
  onEdit: VoidFunction
  onDelete: VoidFunction
}) {
  return (
    <div onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <Menu appearance="standard" gutter={4} placement="bottom-end">
        <Menu.Trigger
          as={IconButton}
          icon={<Icon name="outline-dots" />}
          variant="ghost"
          size="small"
          class="size-6 rounded-md"
          aria-label={props.labels.moreLabel}
        />
        <Menu.Portal>
          <Menu.Content>
            <Menu.Item onSelect={props.onEdit}>{props.labels.editLabel}</Menu.Item>
            <Menu.Item onSelect={props.onDelete}>{props.labels.deleteLabel}</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </div>
  )
}

function observableChange(previous: SessionReviewState, next: SessionReviewState) {
  if (previous === next) return false

  if (previous.status !== "active" || next.status !== "active") return previous.status !== next.status

  return previous.open !== next.open || previous.mounted !== next.mounted || previous.forced !== next.forced
}

/** The open files near the scroll viewport, or null while it has no size, so a hidden review mounts nothing. */
function measureVisibleReviewFiles(
  scroll: HTMLDivElement | undefined,
  nodes: ReadonlyMap<string, HTMLDivElement>,
  state: SessionReviewState,
) {
  if (!scroll || state.status !== "active") return null

  const root = scroll.getBoundingClientRect()

  if (root.width <= 0 || root.height <= 0) return null

  const top = root.top - REVIEW_MOUNT_MARGIN
  const bottom = root.bottom + REVIEW_MOUNT_MARGIN
  const visible = new Set<string>()

  for (const [file, el] of nodes) {
    if (!state.openSet.has(file)) continue
    const rect = el.getBoundingClientRect()

    if (rect.bottom < top || rect.top > bottom) continue
    visible.add(file)
  }

  return visible
}

function diffId(file: string): string | undefined {
  const sum = checksum(file)

  if (!sum) return

  return `session-review-diff-${sum}`
}

export const SessionReview = (props: SessionReviewProps) => {
  let scroll: HTMLDivElement | undefined
  let frameId: number | undefined
  const i18n = useI18n()
  const fileComponent = useFileComponent()
  const anchors = new Map<string, HTMLElement>()
  const nodes = new Map<string, HTMLDivElement>()

  const files = createMemo(() => props.diffs.map((diff) => diff.file!))

  let reviewCurrent = createSessionReviewState(
    untrack(files),
    untrack(() => props.open),
  )

  const [reviewState, setReviewState] = createSignal(reviewCurrent)

  const dispatchReview = (event: SessionReviewEvent) => {
    const previous = reviewCurrent
    const step = transitionSessionReview(previous, event)
    reviewCurrent = step.state

    // A queued measurement alone changes nothing on screen, so a scrolled frame writes no signal.
    if (observableChange(previous, step.state)) setReviewState(step.state)
    step.effects.forEach((effect) => {
      if (effect.type === "notify-open") return props.onOpenChange?.([...effect.files])

      if (effect.type === "schedule-measure") {
        if (frameId === undefined) frameId = requestAnimationFrame(measureViewport)

        return
      }

      if (frameId === undefined) return
      cancelAnimationFrame(frameId)
      frameId = undefined
    })
  }

  const measureViewport = () => {
    frameId = undefined
    dispatchReview({
      type: "viewport.measured",
      visible: measureVisibleReviewFiles(scroll, nodes, reviewCurrent),
    })
  }

  const resizeObserver =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => dispatchReview(MEASURE_REQUESTED_EVENT))

  const [commentModes, setCommentModes] = createSignal(EMPTY_REVIEW_COMMENT_MODES)

  const dispatchComment = (file: string, event: LineCommentEvent) => {
    const step = transitionReviewCommentModes(untrack(commentModes), file, event)
    setCommentModes(step.modes)

    return step.effects
  }

  const open = () => selectSessionReviewOpen(reviewState())

  const itemsMap = createMemo(() =>
    Object.fromEntries(
      props.diffs
        .filter((diff): diff is ReviewDiff => diff.file !== undefined)
        .map((diff) => [diff.file, { ...normalize(diff), preloaded: diff.preloaded }]),
    ),
  )

  const diffStyle = () => props.diffStyle ?? (props.split ? "split" : "unified")
  const current = () => diffStyle() === "current"
  const isSelectionVisible = (range: SelectedLineRange) => !current() || isCurrentSelection(range)

  const grouped = createMemo(() => {
    const byFile = new Map<string, SessionReviewComment[]>()

    for (const comment of props.comments ?? []) {
      if (!isSelectionVisible(comment.selection)) continue
      const list = byFile.get(comment.file)

      if (list) list.push(comment)
      else byFile.set(comment.file, [comment])
    }

    return byFile
  })

  const hasDiffs = () => files().length > 0

  const pinned = (file: string) =>
    reviewFocusPinnedFile(focus.state()) === file ||
    props.focusedFile === file ||
    reviewFileCommentMode(commentModes(), file).status !== "idle"

  const handleScroll: JSX.EventHandler<HTMLDivElement, Event> = (event) => {
    dispatchReview(MEASURE_REQUESTED_EVENT)
    const next = props.onScroll

    if (!next) return

    if (Predicate.isFunction(next)) return next(event)

    next[0](next[1], event)
  }

  createEffect(() => dispatchReview({ type: "props.synced", files: files(), open: props.open }))

  onCleanup(() => {
    resizeObserver?.disconnect()
    dispatchReview(DISPOSED_SESSION_REVIEW_EVENT)
  })

  const handleChange = (next: string[]) => dispatchReview({ type: "open.changed", files: next })

  const handleExpandOrCollapseAll = () => {
    if (open().length > 0) return handleChange([])
    handleChange(
      files().filter((file) => {
        const diff = itemsMap()[file]

        return diff !== undefined && (diff.additions !== 0 || diff.deletions !== 0)
      }),
    )
  }

  const openFileLabel = () => i18n.t("ui.sessionReview.openFile")
  const expandLabel = () =>
    open().length > 0 ? i18n.t("ui.sessionReview.collapseAll") : i18n.t("ui.sessionReview.expandAll")

  const focus = createReviewFocusDriver({
    focusedComment: () => props.focusedComment,
    // Before the diffs load, wait for them instead of failing the request.
    isAvailable: (target) => {
      if (!hasDiffs()) return true
      const diff = itemsMap()[target.file]

      return diff !== undefined && (diff.additions !== 0 || diff.deletions !== 0)
    },
    root: () => scroll,
    findComment: (file, commentId) => {
      const anchor = anchors.get(file)?.querySelector(`[data-comment-id="${CSS.escape(commentId)}"]`)

      if (!(anchor instanceof HTMLElement)) return

      if (anchor.style.pointerEvents === "none" || anchor.style.opacity === "0") return

      return anchor
    },
    findFallback: (file) => anchors.get(file),
    scrollTo: (target) => {
      if (!scroll) return
      const rootRect = scroll.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const next = scroll.scrollTop + targetRect.top - rootRect.top - rootRect.height / 2 + targetRect.height / 2
      scroll.scrollTop = Math.max(0, next)
    },
    onOpenComment: (file, commentId) => {
      const comment = grouped().get(file)?.find((item) => item.id === commentId)

      if (comment) dispatchComment(file, { type: "comment.focused", id: comment.id, range: comment.selection })
    },
    onExpandFile: (file) => {
      const current = open()

      if (!current.includes(file)) handleChange([...current, file])
    },
    onAcknowledge: () => props.onFocusedCommentChange?.(null),
  })

  return (
    <div
      data-component="session-review"
      data-change-summary={props.changeSummary ? "" : undefined}
      class={props.class}
      classList={props.classList}
    >
      <div data-slot="session-review-header" class={props.classes?.header}>
        <div data-slot="session-review-title">
          {props.title === undefined ? i18n.t("ui.sessionReview.title") : props.title}
        </div>
        <Show when={hasDiffs()}>
          <DiffChanges appearance="standard" changes={props.diffs} />
        </Show>
        <div data-slot="session-review-actions">
          <Show when={hasDiffs() && props.onDiffStyleChange}>
            <SegmentedControl
              class="session-review-diff-style"
              value={diffStyle()}
              onChange={(style) => {
                if (style !== "unified" && style !== "split") return
                props.onDiffStyleChange?.(style)
              }}
            >
              <For each={["unified", "split"] as const}>
                {(style) => (
                  <SegmentedControlItem value={style}>
                    {i18n.t(
                      style === "unified" ? "ui.sessionReview.diffStyle.unified" : "ui.sessionReview.diffStyle.split",
                    )}
                  </SegmentedControlItem>
                )}
              </For>
            </SegmentedControl>
          </Show>
          <Show when={hasDiffs() && props.onToggleCurrent}>
            <Tooltip appearance="standard" value={i18n.t("ui.sessionReview.current")} placement="top" gutter={4}>
              <IconButton
                icon={<Icon name="code-lines" />}
                variant="ghost"
                size="large"
                aria-label={i18n.t("ui.sessionReview.current")}
                aria-pressed={current()}
                state={current() ? "pressed" : "rest"}
                onClick={() => props.onToggleCurrent?.()}
              />
            </Tooltip>
            <Tooltip appearance="standard" value={expandLabel()} placement="top" gutter={4}>
              <IconButton
                icon={<Icon name="chevron-grabber-vertical" />}
                variant="ghost"
                size="large"
                aria-label={expandLabel()}
                onClick={handleExpandOrCollapseAll}
              />
            </Tooltip>
          </Show>
          <Show when={hasDiffs() && !props.onToggleCurrent}>
            <Button
              size="small"
              icon="chevron-grabber-vertical"
              class="shrink-0 whitespace-nowrap justify-start"
              onClick={handleExpandOrCollapseAll}
            >
              {expandLabel()}
            </Button>
          </Show>
          {props.actions}
        </div>
      </div>

      <div
        data-slot="session-review-scroll"
        data-scrollable
        ref={(el) => {
          scroll = el
          props.scrollRef?.(el)
          resizeObserver?.observe(el)
          dispatchReview(MEASURE_REQUESTED_EVENT)
        }}
        onScroll={handleScroll}
        classList={{
          [props.classes?.root ?? ""]: !!props.classes?.root,
        }}
      >
        <div
          data-slot="session-review-container"
          class={props.classes?.container}
          ref={(el) => {
            resizeObserver?.observe(el)
            dispatchReview(MEASURE_REQUESTED_EVENT)
          }}
        >
          <Show when={hasDiffs()} fallback={props.empty}>
            <div data-slot="session-review-list" class="pb-6">
              <Accordion multiple value={open()} onChange={handleChange}>
                <For each={files()}>
                  {(file) => {
                    const diff = () => itemsMap()[file]

                    // binary files have empty diffs that we can't render
                    const diffCanRender = () => diff().additions !== 0 || diff().deletions !== 0

                    const expanded = createMemo(() => selectSessionReviewExpanded(reviewState(), file, diffCanRender()))

                    const comments = createMemo(() => grouped().get(file) ?? [])
                    const commentedLines = createMemo(() => comments().map((c) => c.selection))

                    // Keep Current's inputs stable when a list refresh returns the same patch.
                    const fileDiff = createMemo(() => diff().fileDiff, undefined, { equals: areDiffTargetsEqual })
                    const deletedByStatus = createMemo(() => diff().status === "deleted")
                    const changedLines = () => diff().additions + diff().deletions
                    const mediaKind = createMemo(() => mediaKindFromPath(file))

                    const body = createMemo(() =>
                      selectSessionReviewFileBody(reviewState(), {
                        file,
                        canRender: diffCanRender(),
                        changedLines: changedLines(),
                        isMedia: !!mediaKind(),
                        pinned: pinned(file),
                      }),
                    )

                    const isAdded = () =>
                      diff().status === "added" ||
                      (fileDiff().deletionCharacterCount === 0 && fileDiff().additionCharacterCount > 0)

                    const isDeleted = () =>
                      deletedByStatus() ||
                      (fileDiff().additionCharacterCount === 0 && fileDiff().deletionCharacterCount > 0)

                    const viewerDiff = createMemo(() =>
                      current() && body() === "mounted" && !isDeleted() ? currentDiff(fileDiff()) : fileDiff(),
                    )

                    const commentsUi = createLineCommentController<SessionReviewComment>({
                      comments,
                      isSelectionVisible,
                      label: i18n.t("ui.lineComment.submit"),
                      draftKey: () => file,
                      mention: props.lineCommentMention,
                      machine: {
                        mode: createMemo(() => reviewFileCommentMode(commentModes(), file)),
                        dispatch: (event) => dispatchComment(file, event),
                      },
                      getSide: selectionSide,
                      onSubmit: ({ comment, selection }) => {
                        props.onLineComment?.({
                          file,
                          selection,
                          comment,
                          preview: selectionPreview(diff(), selection),
                        })
                      },
                      onUpdate: ({ id, comment, selection }) => {
                        props.onLineCommentUpdate?.({
                          id,
                          file,
                          selection,
                          comment,
                          preview: selectionPreview(diff(), selection),
                        })
                      },
                      onDelete: (comment) => {
                        props.onLineCommentDelete?.({
                          id: comment.id,
                          file,
                        })
                      },
                      editSubmitLabel: props.lineCommentActions?.saveLabel,
                      renderCommentActions: props.lineCommentActions
                        ? (comment, controls) => (
                            <ReviewCommentMenu
                              labels={props.lineCommentActions!}
                              onEdit={controls.edit}
                              onDelete={controls.remove}
                            />
                          )
                        : undefined,
                    })

                    onCleanup(() => {
                      anchors.delete(file)
                      nodes.delete(file)
                      dispatchReview(MEASURE_REQUESTED_EVENT)
                    })

                    const handleLineSelected = (range: SelectedLineRange | null) => {
                      if (!props.onLineComment) return
                      commentsUi.onLineSelected(range)
                    }

                    const handleLineSelectionEnd = (range: SelectedLineRange | null) => {
                      if (!props.onLineComment) return
                      commentsUi.onLineSelectionEnd(range)
                    }

                    const changes = (summary = false) => (
                      <>
                        <Switch>
                          <Match when={isAdded()}>
                            <div data-slot="session-review-change-group" data-type="added">
                              <span data-slot="session-review-change" data-type="added">
                                {i18n.t("ui.sessionReview.change.added")}
                              </span>
                              <DiffChanges appearance="standard" changes={diff()} />
                            </div>
                          </Match>
                          <Match when={isDeleted()}>
                            <span data-slot="session-review-change" data-type="removed">
                              {i18n.t("ui.sessionReview.change.removed")}
                            </span>
                            <Show when={summary}>
                              <DiffChanges appearance="standard" changes={diff()} />
                            </Show>
                          </Match>
                          <Match when={!!mediaKind()}>
                            <span data-slot="session-review-change" data-type="modified">
                              {i18n.t("ui.sessionReview.change.modified")}
                            </span>
                          </Match>
                          <Match when={true}>
                            <DiffChanges appearance="standard" changes={diff()} />
                          </Match>
                        </Switch>
                      </>
                    )

                    return (
                      <Accordion.Item
                        value={diffCanRender() ? file : null!}
                        id={diffId(file)}
                        data-file={file}
                        data-slot="session-review-accordion-item"
                        data-selected={props.focusedFile === file ? "" : undefined}
                      >
                        <StickyAccordionHeader>
                          <Accordion.Trigger disabled={!diffCanRender()} class="cursor-default">
                            <div data-slot="session-review-trigger-content">
                              <div data-slot="session-review-file-info">
                                <FileIcon node={{ path: file, type: "file" }} />
                                <div data-slot="session-review-file-name-container">
                                  <Show when={file.includes("/")}>
                                    <span data-slot="session-review-directory">{`\u202A${getDirectory(file)}\u202C`}</span>
                                  </Show>
                                  <span data-slot="session-review-filename">{getFilename(file)}</span>
                                  <Show when={props.onViewFile && diffCanRender() && !props.changeSummary}>
                                    <Tooltip appearance="standard" value={openFileLabel()} placement="top" gutter={4}>
                                      <button
                                        data-slot="session-review-view-button"
                                        type="button"
                                        aria-label={openFileLabel()}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          props.onViewFile?.(file)
                                        }}
                                      >
                                        <Icon name="open-file" size="small" />
                                      </button>
                                    </Tooltip>
                                  </Show>
                                </div>
                              </div>
                              <Show when={!props.changeSummary || !diffCanRender()}>
                                <div data-slot="session-review-trigger-actions">
                                  {changes()}
                                  <Show when={diffCanRender()}>
                                    <span data-slot="session-review-diff-chevron">
                                      <Icon name="chevron-down" />
                                    </span>
                                  </Show>
                                </div>
                              </Show>
                            </div>
                          </Accordion.Trigger>
                        </StickyAccordionHeader>
                        <Show when={props.changeSummary && expanded()}>
                          <div data-slot="session-review-change-summary">
                            {changes(true)}
                            <Show when={props.onViewFile}>
                              <Button
                                data-slot="session-review-summary-open-file"
                                size="small"
                                variant="ghost"
                                icon="open-file"
                                onClick={() => props.onViewFile?.(file)}
                              >
                                {openFileLabel()}
                              </Button>
                            </Show>
                          </div>
                        </Show>
                        <Accordion.Content data-slot="session-review-accordion-content">
                          <div
                            data-slot="session-review-diff-wrapper"
                            ref={(el) => {
                              anchors.set(file, el)
                              nodes.set(file, el)
                              dispatchReview(MEASURE_REQUESTED_EVENT)
                              focus.poke()
                            }}
                          >
                            <Show when={expanded() && !(current() && isDeleted())}>
                              <Switch>
                                <Match when={body() === "placeholder"}>
                                  <div
                                    data-slot="session-review-diff-placeholder"
                                    class="rounded-lg border border-v2-border-border-muted bg-background-stronger/40"
                                    style={{ height: "160px" }}
                                  />
                                </Match>
                                <Match when={body() === "too-large"}>
                                  <div data-slot="session-review-large-diff">
                                    <div data-slot="session-review-large-diff-title">
                                      {i18n.t("ui.sessionReview.largeDiff.title")}
                                    </div>
                                    <div data-slot="session-review-large-diff-meta">
                                      {i18n.t("ui.sessionReview.largeDiff.meta", {
                                        limit: MAX_DIFF_CHANGED_LINES.toLocaleString(),
                                        current: changedLines().toLocaleString(),
                                      })}
                                    </div>
                                    <div data-slot="session-review-large-diff-actions">
                                      <Button
                                        size="normal"
                                        variant="neutral"
                                        onClick={() => dispatchReview({ type: "force.requested", file })}
                                      >
                                        {i18n.t("ui.sessionReview.largeDiff.renderAnyway")}
                                      </Button>
                                    </div>
                                  </div>
                                </Match>
                                <Match when={body() === "mounted"}>
                                  <Dynamic
                                    component={fileComponent}
                                    mode="diff"
                                    fileDiff={viewerDiff()}
                                    preloadedDiff={current() ? undefined : diff().preloaded}
                                    diffStyle={diffStyle() === "split" ? "split" : "unified"}
                                    overflow={props.overflow ?? "wrap"}
                                    disableLineNumbers={props.disableLineNumbers}
                                    onRendered={() => {
                                      props.onDiffRendered?.()
                                      focus.poke()
                                    }}
                                    enableLineSelection={props.onLineComment != null}
                                    enableGutterUtility={props.onLineComment != null}
                                    onLineSelected={handleLineSelected}
                                    onLineSelectionEnd={handleLineSelectionEnd}
                                    annotations={commentsUi.annotations()}
                                    renderAnnotation={commentsUi.renderAnnotation}
                                    renderGutterUtility={
                                      props.onLineComment ? commentsUi.renderGutterUtility : undefined
                                    }
                                    onCommentSelection={props.onLineComment ? commentsUi.commentSelection() : undefined}
                                    selectedLines={commentsUi.selected()}
                                    commentedLines={commentedLines()}
                                    media={{
                                      mode: "auto",
                                      path: file,
                                      deleted: deletedByStatus(),
                                      readFile: deletedByStatus() ? undefined : props.readFile,
                                    }}
                                  />
                                </Match>
                              </Switch>
                            </Show>
                          </div>
                        </Accordion.Content>
                      </Accordion.Item>
                    )
                  }}
                </For>
              </Accordion>
            </div>
          </Show>
        </div>
      </div>
    </div>
  )
}

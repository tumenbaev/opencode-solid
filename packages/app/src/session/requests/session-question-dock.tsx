import { For, Show, createEffect, createMemo, createUniqueId, onCleanup, onMount, type Component } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { IconButton } from "@opencode/ui/icon-button"
import { Tooltip } from "@opencode/ui/tooltip"
import { DockPrompt } from "@opencode/session-ui/dock-prompt"
import { Markdown } from "@opencode/session-ui/markdown"
import { Icon } from "@opencode/ui/icon"
import { Keybind } from "@opencode/ui/keybind"
import { useSpring } from "@opencode/ui/motion-spring"
import { frameLoop, observeReducedMotion, prefersReducedMotion, Spring } from "@opencode/ui/motion"
import type { FormInfo } from "@opencode/client/promise"
import { useLanguage } from "@/runtime/i18n/language"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { useCommand } from "@/shell/commands/command"
import { useServerSDK } from "@/runtime/server/client"
import { createQuestionDock } from "./question-controller"
import { questionProblem, type QuestionProblem, type QuestionSendAction } from "./question-machine"
import { questionEnter } from "./question-keys"
import { morph } from "../composer/spring-height"
import "./session-question-dock.css"

const IS_MAC = /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)

// Keys typed closer together than this are still the chat draft's, so an arriving question drops them.
const TYPING_PAUSE_MS = 800

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"])

// When a key was last pressed anywhere, so a question can tell whether it arrived while someone was typing.
let lastKeyAt = Number.NEGATIVE_INFINITY

document.addEventListener("keydown", () => (lastKeyAt = performance.now()), { capture: true, passive: true })

function Mark(props: { multi: boolean; picked: boolean }) {
  return (
    <span data-slot="question-option-check" aria-hidden="true">
      <span data-slot="question-option-box" data-type={props.multi ? "checkbox" : "radio"} data-picked={props.picked}>
        <Show when={props.multi} fallback={<span data-slot="question-option-radio-dot" />}>
          <Icon name="check" size="normal" />
        </Show>
      </span>
    </span>
  )
}

function Option(props: {
  id: string
  active: boolean
  multi: boolean
  picked: boolean
  label: string
  description?: string
  number: number
  disabled: boolean
  ref: (el: HTMLDivElement) => void
  onClick: VoidFunction
}) {
  let pointer: { x: number; y: number } | undefined

  return (
    <div
      ref={props.ref}
      id={props.id}
      data-slot="question-option"
      data-active={props.active || undefined}
      data-picked={props.picked}
      data-disabled={props.disabled}
      role="option"
      aria-selected={props.picked}
      aria-keyshortcuts={props.number <= 9 ? String(props.number) : undefined}
      aria-disabled={props.disabled}
      onPointerDown={(event) => (pointer = { x: event.clientX, y: event.clientY })}
      onClick={(event) => {
        const moved = pointer && (event.clientX !== pointer.x || event.clientY !== pointer.y)

        pointer = undefined

        if (props.disabled) return

        const selection = window.getSelection()

        // Padding and nonselectable marks can retain an old highlight without selecting text.
        if (
          event.detail > 0 &&
          (moved || event.shiftKey) &&
          !(event.target instanceof Element && event.target.closest('[data-slot="question-option-check"]')) &&
          selection &&
          !selection.isCollapsed &&
          selection.getRangeAt(0).intersectsNode(event.currentTarget)
        )
          return

        props.onClick()
      }}
    >
      <Mark multi={props.multi} picked={props.picked} />
      <span data-slot="question-option-main">
        <span data-slot="option-label">
          <bdi>{props.label}</bdi>
        </span>
        <Show when={props.description}>
          <span data-slot="option-description">
            <bdi>{props.description}</bdi>
          </span>
        </Show>
      </span>
      <Show when={props.number <= 9}>
        <Keybind
          keys={[String(props.number)]}
          variant={props.picked ? "outline" : "neutral"}
          data-slot="question-option-shortcut"
          aria-hidden="true"
        />
      </Show>
    </div>
  )
}

export const SessionQuestionDock: Component<{
  request: FormInfo
  onSubmit?: () => void
  respond?: (action: QuestionSendAction) => void
}> = (props) => {
  const language = useLanguage()
  const command = useCommand()

  const form = createQuestionDock({
    ...(props.respond ? { respond: props.respond } : { sdk: useServerSDK() }),
    language,
    request: () => props.request,
    onSubmit: () => props.onSubmit?.(),
  })

  const questions = form.questions

  const total = createMemo(() => questions().length)

  const [store, setStore] = createStore({
    // The question whose answer the user tried to send while it would be rejected; its problem shows until fixed.
    // SAFETY: widens the initial undefined to the type of a question's index.
    checked: undefined as number | undefined,
    // The answer highlighted by the arrow keys or pointer while focus stays on the list.
    // SAFETY: widens the initial undefined to the type of a highlighted answer's index.
    activeOption: undefined as number | undefined,
    keyboard: false,
    reducedMotion: prefersReducedMotion(),
    minimized: false,
    optionsHeight: 180,
  })

  onCleanup(observeReducedMotion(() => setStore("reducedMotion", prefersReducedMotion())))

  let root: HTMLDivElement | undefined
  let detailsRef: HTMLDivElement | undefined
  let optionsRef: HTMLDivElement | undefined
  let customInput: HTMLTextAreaElement | undefined
  let dismissRef: HTMLButtonElement | undefined
  let foldRef: HTMLButtonElement | undefined
  const optsRef: HTMLDivElement[] = []

  const question = createMemo(() => questions()[form.tab()])
  const options = createMemo(() => question()?.options ?? [])
  const draft = () => form.draft(form.tab())
  const input = () => draft().customText
  const hasInput = () => !!input().trim()
  const customChosen = () => draft().customSelected && hasInput()
  const picked = (answer: string) => draft().selected.includes(answer)
  const multi = createMemo(() => question()?.multiple === true)
  const answerLabel = () => language.t("ui.question.custom.placeholder")
  const allowCustom = () => question()?.custom === true

  const problemText = (value: QuestionProblem) => {
    if (value.type === "required") return language.t("session.question.problem.required")

    return language.plural(
      value.type === "min" ? "session.question.problem.min" : "session.question.problem.max",
      value.count,
    )
  }

  const problem = createMemo(() => {
    const spec = question()

    if (!spec || store.checked !== form.tab()) return undefined

    return questionProblem(spec, draft())
  })

  const activeOption = () => store.activeOption

  const setActiveOption = (index: number | undefined) => setStore("activeOption", index)

  const listID = createUniqueId()

  const questionID = `${listID}-question`

  const optionID = (index: number) => `${listID}-${form.tab()}-${index}`

  const activeDescendant = () => {
    const index = activeOption()

    return index === undefined ? undefined : optionID(index)
  }

  const last = createMemo(() => form.tab() >= total() - 1)

  const lastLabel = () => language.t("ui.promptInput.send")

  const advanceLabel = () => (last() ? lastLabel() : language.t("ui.common.next"))

  const collapse = useSpring(
    () => (store.minimized ? 1 : 0),
    { visualDuration: 0.3, bounce: 0 },
    () => (store.reducedMotion || store.keyboard ? store.minimized : undefined),
  )

  const hidden = createMemo(() => Math.max(0, Math.min(1, collapse())))
  const optionsOff = createMemo(() => hidden() > 0.98)

  const measure = () => {
    if (!root) return

    if (customInput) fitCustomAnswer(customInput)

    const scroller = document.querySelector('[data-slot="session-timeline-scroll"] > .scroll-view__viewport')
    const head = scroller instanceof HTMLElement ? scroller.firstElementChild : undefined

    const top =
      head instanceof HTMLElement && head.classList.contains("sticky")
        ? head.getBoundingClientRect().bottom
        : scroller instanceof HTMLElement
          ? scroller.getBoundingClientRect().top
          : 0

    const dock = root.closest('[data-component="session-composer-dock"]')
    // In the app this row can have zero height and overflow upward; the containing panel bounds the question.
    const column = bounds(dock?.parentElement)
    const parent = dock?.parentElement?.getBoundingClientRect()
    const edge = parent && parent.width > 0 ? parent.bottom : Infinity
    const view = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : Infinity
    const bottom = Math.min(window.innerHeight, view, column?.bottom ?? Infinity, edge)

    const around =
      dock instanceof HTMLElement
        ? Math.max(0, dock.getBoundingClientRect().height - root.getBoundingClientRect().height)
        : 0

    const gap = 8
    const max = Math.max(240, Math.floor(bottom - Math.max(0, top, column?.top ?? 0) - around - gap))
    root.style.setProperty("--question-prompt-max-height", `${max}px`)
  }

  const highlight = (index: number) => {
    setActiveOption(index)
    const row = optsRef[index]
    if (!row || !optionsRef) return
    optionsRef.scrollTop = Math.min(
      row.offsetTop,
      Math.max(optionsRef.scrollTop, row.offsetTop + row.offsetHeight - optionsRef.clientHeight),
    )
  }

  const focusField = () => {
    if (!matchMedia("(pointer: coarse)").matches) customInput?.focus({ preventScroll: true })
  }

  // The answer the list highlights when it takes focus: the first picked one, or the first.
  const restingOption = () =>
    Math.max(
      0,
      options().findIndex((item) => picked(item.value)),
    )

  // Where a question starts: on its answers, or in the field when it has none or already holds a typed answer.
  const land = () => {
    setActiveOption(undefined)

    if (allowCustom() && (options().length === 0 || (draft().customSelected && input()))) return focusField()
    optionsRef?.focus({ preventScroll: true })
    highlight(restingOption())
  }

  onMount(() => {
    let raf: number | undefined

    const update = () => {
      if (raf !== undefined) cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        raf = undefined
        measure()
      })
    }

    measure()
    makeEventListener(window, "resize", update)

    if (window.visualViewport) {
      makeEventListener(window.visualViewport, "resize", update)
      makeEventListener(window.visualViewport, "scroll", update)
    }

    const dock = root?.closest('[data-component="session-composer-dock"]')
    const scroller = document.querySelector('[data-slot="session-timeline-scroll"] > .scroll-view__viewport')
    createResizeObserver([dock, scroller, customInput], update)

    onCleanup(() => {
      if (raf !== undefined) cancelAnimationFrame(raf)
    })

    if (root) guardArrival(root)
    land()
  })

  // Focus moves to the arriving question, but keys still being typed for the chat draft as it arrives answer nothing:
  // while someone is typing, each key closer than a pause to the one before is dropped, until a pause or a click.
  const guardArrival = (el: HTMLElement) => {
    let typed = lastKeyAt

    let guarding = performance.now() - typed < TYPING_PAUSE_MS

    if (!guarding) return

    makeEventListener(el, "pointerdown", () => (guarding = false))
    makeEventListener(
      el,
      "keydown",
      (event) => {
        if (!guarding || MODIFIER_KEYS.has(event.key)) return

        // Shortcuts pass, except Cmd/Ctrl+Enter, which sends a chat draft and would also send the question.
        if ((event.ctrlKey || event.metaKey) && event.key !== "Enter") return

        const now = performance.now()

        guarding = now - typed < TYPING_PAUSE_MS
        typed = now

        if (!guarding) return
        event.preventDefault()
        event.stopPropagation()
      },
      { capture: true },
    )
  }

  createEffect(() => {
    const el = optionsRef

    if (!el) return
    const update = () => setStore("optionsHeight", (height) => Math.max(height, el.scrollHeight))
    update()
    createResizeObserver(el, update)
  })

  // The custom answer's field fits its text as it is typed and when another question's answer shows in it.
  createEffect(() => {
    input()

    if (customInput) fitCustomAnswer(customInput)
  })

  const sending = form.busy

  // Keys on the answer list, which keeps focus while the highlight moves. Typing a custom answer needs the field.
  const listKeys = (event: KeyboardEvent) => {
    const size = options().length

    const active = activeOption()

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()

      const step = event.key === "ArrowDown" ? 1 : -1

      if (active === undefined) return highlight(step > 0 ? 0 : size - 1)

      // Down from the last answer goes on to the field, or wraps without one; Up from the first wraps to the last.
      if (active + step === size) {
        if (!allowCustom()) return highlight(0)

        setActiveOption(undefined)

        return customInput?.focus({ preventScroll: true })
      }

      highlight(active + step < 0 ? size - 1 : active + step)

      return
    }

    if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      highlight(event.key === "Home" ? 0 : size - 1)

      return
    }

    const enter = questionEnter(event)

    if (enter === "submit") {
      event.preventDefault()

      if (!event.repeat) enterAnswer()

      return
    }

    if (event.key === " " || enter === "select") {
      event.preventDefault()
      if (!event.repeat && active !== undefined) selectOption(active)

      return
    }

    // Typing starts the custom answer, as typing anywhere starts the chat draft.
    if (event.key.length === 1 && allowCustom() && customInput) {
      customInput.focus({ preventScroll: true })
      customInput.setSelectionRange(customInput.value.length, customInput.value.length)
    }
  }

  const nav = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return

    if (event.key === "Escape") {
      event.preventDefault()
      form.dismiss()

      return
    }

    const previous = IS_MAC
      ? event.metaKey && !event.ctrlKey && !event.altKey && event.key === "["
      : event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowLeft"

    if (previous) {
      if (event.repeat) return
      event.preventDefault()
      back()

      return
    }

    if ((event.metaKey || event.ctrlKey) && questionEnter(event) === "submit") {
      event.preventDefault()
      if (!event.repeat) enterAnswer()

      return
    }

    if (event.target === customInput || store.minimized || sending()) return
    if (event.altKey || event.ctrlKey || event.metaKey) return

    if (/^[1-9]$/.test(event.key)) {
      const index = Number(event.key) - 1

      if (index >= options().length) return
      event.preventDefault()
      if (!event.repeat) answer(index)

      return
    }

    if (event.target === optionsRef) listKeys(event)
  }

  const selectOption = (optIndex: number) => {
    if (sending()) return
    const opt = options()[optIndex]

    if (!opt) return
    form.pick(opt.value)
    highlight(optIndex)
  }

  // A click or number picks and advances on single-choice questions, but only toggles a multiselect.
  const answer = (index: number) => {
    selectOption(index)
    if (!multi()) next()
  }

  // Enter submits the marked answers. Only a single-choice list commits the highlight first.
  const enterAnswer = () => {
    const active = document.activeElement === optionsRef ? activeOption() : undefined

    if (active !== undefined && !multi()) selectOption(active)
    next()
  }

  const next = () => {
    if (sending()) return

    const spec = question()
    if (spec && questionProblem(spec, draft())) return setStore("checked", form.tab())
    if (!last()) return jump(form.tab() + 1)

    // Sending from the last question goes back to the first one the server would reject.
    const first = questions().findIndex((item, index) => questionProblem(item, form.draft(index)))
    if (first >= 0) {
      jump(first)
      setStore("checked", first)

      return
    }

    form.reply()
  }

  const back = () => {
    if (sending() || form.tab() <= 0) return
    jump(form.tab() - 1)
  }

  const jump = (tab: number) => {
    if (sending() || tab === form.tab()) return

    const body = root?.querySelector<HTMLElement>('[data-slot="question-body"]')

    const from = body?.getBoundingClientRect().height

    setActiveOption(undefined)
    form.selectTab(tab)

    if (detailsRef) detailsRef.scrollTop = 0

    if (optionsRef) {
      optionsRef.scrollTop = 0
      setStore("optionsHeight", optionsRef.scrollHeight)
    }

    if (body && from !== undefined) resize(body, from)

    // Folded, switching questions only changes the header, so focus stays on the dash that was pressed.
    if (!store.minimized) land()
  }

  let stopResize: (() => void) | undefined

  // Switching questions springs the card from the old question's height to the new one's, on the composer docks' height
  // spring, and the card's edge clips the new question while it moves. The target is read each frame, so a question
  // whose Markdown renders late still lands on its height, and a switch mid-way starts from the height shown.
  const resize = (body: HTMLElement, from: number) => {
    stopResize?.()

    if (store.reducedMotion) return
    const spring = Spring.fromDuration(from, morph())

    let first = true

    const stop = () => {
      remove()
      stopResize = undefined
      ;["height", "flex", "overflow"].forEach((prop) => body.style.removeProperty(prop))
    }

    // The card grows to fill the dock, which would override a height, so it holds its own size while it moves.
    body.style.flex = "none"
    body.style.overflow = "clip"
    body.style.height = `${from}px`

    const remove = frameLoop.add((dt) => {
      if (!body.isConnected) {
        stop()

        return false
      }

      // Read with the card's own layout, so the target keeps the dock's height limit.
      ;["height", "flex"].forEach((prop) => body.style.removeProperty(prop))
      spring.set(body.getBoundingClientRect().height)

      // Questions of the same size can still differ by a pixel or two, which a spring would only creep across.
      const settled = first && Math.abs(spring.target - from) < 4
      first = false

      const value = spring.step(dt)

      if (settled || (value === spring.target && spring.velocity === 0)) {
        stop()

        return false
      }

      body.style.flex = "none"
      body.style.height = `${value}px`

      return true
    })

    stopResize = stop
  }

  onCleanup(() => stopResize?.())

  command.register("session.question.back", () => [
    {
      id: "session.question.back",
      title: language.t("ui.common.back"),
      keybind: IS_MAC ? "mod+[" : "alt+arrowleft",
      hidden: true,
      // Stay registered while sending so the shortcut does not fall through to history navigation.
      disabled: form.tab() <= 0,
      when: () => form.tab() > 0,
      onSelect: back,
    },
  ])

  const minimize = () => {
    if (sending() || store.minimized) return

    if (optionsRef) setStore("optionsHeight", optionsRef.offsetHeight)

    setStore("minimized", true)

    // The answers turn inert, so focus in them, or already dropped to the page by a press on the header, moves to the fold
    // button.
    if (root?.contains(document.activeElement) || document.activeElement === document.body)
      foldRef?.focus({ preventScroll: true, focusVisible: store.keyboard })
  }

  const restore = () => {
    if (sending() || !store.minimized) return
    setStore("minimized", false)

    land()
  }

  const toggleFold = () => (store.minimized ? restore() : minimize())

  // The header folds the question, except when following a link, pressing a button or selecting text.
  const foldFromHeader = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return

    if (
      !event.target.closest('[data-slot="question-header"]') ||
      event.target.closest('a, button, [data-slot="question-header-actions"]')
    )
      return

    if (window.getSelection()?.isCollapsed === false) return

    toggleFold()
  }

  const customField = () => (
    <textarea
      ref={(el) => (customInput = el)}
      data-slot="question-custom-input"
      data-scrollable
      rows={1}
      dir="auto"
      aria-label={answerLabel()}
      aria-describedby={questionID}
      placeholder={answerLabel()}
      data-unchosen={(!draft().customSelected && hasInput()) || undefined}
      value={input()}
      disabled={sending()}
      onFocus={() => setActiveOption(undefined)}
      onClick={() => {
        if (hasInput()) form.selectCustom()
      }}
      onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229) return

        // Escape leaves the field for the answers, or for Dismiss without any, so a second Escape dismisses.
        if (e.key === "Escape") {
          e.preventDefault()

          if (options().length === 0) return dismissRef?.focus()
          optionsRef?.focus({ preventScroll: true })
          highlight(restingOption())

          return
        }

        if ((e.metaKey || e.ctrlKey) && !e.altKey) return

        // Up from the first line of the composer's field returns to the last answer.
        if (
          options().length > 0 &&
          e.key === "ArrowUp" &&
          !e.shiftKey &&
          !e.altKey &&
          e.currentTarget.selectionStart === e.currentTarget.selectionEnd &&
          caretOnFirstLine(e.currentTarget)
        ) {
          e.preventDefault()
          optionsRef?.focus({ preventScroll: true })
          highlight(options().length - 1)

          return
        }

        // Leave Shift+Enter to the textarea for a new line.
        if (questionEnter(e) !== "submit") return
        e.preventDefault()

        if (!e.repeat) next()
      }}
      onInput={(e) => form.input(e.currentTarget.value)}
    />
  )

  return (
    <div
      data-component="session-question-dock"
      data-keyboard={store.keyboard}
      data-minimized={store.minimized || undefined}
      onPointerDown={() => setStore("keyboard", false)}
      onKeyDown={() => setStore("keyboard", true)}
      onClick={foldFromHeader}
    >
      <DockPrompt
        kind="question"
        ref={(el) => (root = el)}
        onKeyDown={nav}
        header={
          <>
            <div data-slot="question-header-top">
              <div data-slot="question-header-actions">
                <div data-slot="question-fold-swap">
                  <Show when={!store.minimized}>
                    <button
                      ref={(el) => (foldRef = el)}
                      type="button"
                      data-slot="question-fold-toggle"
                      disabled={sending()}
                      onClick={minimize}
                      aria-expanded="true"
                      aria-label={language.t("session.question.minimize")}
                    >
                      <Icon name="chevron-down" size="normal" />
                    </button>
                  </Show>
                  <Show when={total() > 1}>
                    <div data-slot="question-progress">
                      <For each={questions()}>
                        {(_, i) => (
                          <button
                            type="button"
                            data-slot="question-progress-segment"
                            data-active={i() === form.tab()}
                            data-answered={form.answered(i())}
                            disabled={sending()}
                            onClick={() => jump(i())}
                            aria-label={language.t("session.question.number", { number: i() + 1 })}
                            aria-current={i() === form.tab() ? "step" : undefined}
                          >
                            <span data-slot="question-progress-bar" aria-hidden="true" />
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
                <div class="flex items-center">
                  {/* Folded, a visible button unfolds the question, beside × rather than over the dashes, which still switch
                      questions. */}
                  <Show when={store.minimized}>
                    <Tooltip placement="top" value={language.t("session.question.restore")}>
                      <IconButton
                        ref={(el) => (foldRef = el)}
                        icon={<Icon name="chevron-down" size="normal" />}
                        variant="ghost"
                        size="large"
                        disabled={sending()}
                        style={{ transform: "rotate(180deg)" }}
                        onClick={restore}
                        aria-expanded="false"
                        aria-label={language.t("session.question.restore")}
                      />
                    </Tooltip>
                  </Show>
                  <Tooltip placement="top" value={language.t("ui.common.dismiss")}>
                    <IconButton
                      ref={(el) => (dismissRef = el)}
                      icon={<Icon name="close" size="normal" />}
                      variant="ghost"
                      size="large"
                      disabled={sending()}
                      onClick={form.dismiss}
                      aria-label={language.t("ui.common.dismiss")}
                      aria-keyshortcuts="Escape"
                    />
                  </Tooltip>
                </div>
              </div>
            </div>
            <div
              data-slot="question-details"
              data-scrollable={!store.minimized || undefined}
              ref={(el) => (detailsRef = el)}
            >
              <div data-slot="question-text" id={questionID}>
                <Markdown text={question()?.question ?? ""} />
              </div>
              <Show when={problem()}>
                {(item) => (
                  <div data-slot="question-problem" role="status">
                    {problemText(item())}
                  </div>
                )}
              </Show>
            </div>
          </>
        }
        footer={
          <>
            <Show when={allowCustom() && options().length > 0}>
              <button
                type="button"
                data-slot="question-custom-mark"
                data-shown={hasInput() || undefined}
                role={multi() ? "checkbox" : "radio"}
                aria-checked={customChosen()}
                aria-label={answerLabel()}
                disabled={sending() || !hasInput()}
                // A click leaves focus where it was, so it never pulls it out of the field or the list. Tab reaches it.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (multi() && customChosen()) return form.deselectCustom()
                  form.selectCustom()
                }}
                onKeyDown={(event) => {
                  if (event.ctrlKey || event.metaKey || questionEnter(event) !== "submit") return
                  event.preventDefault()

                  if (!event.repeat) next()
                }}
              >
                <Mark multi={multi()} picked={customChosen()} />
              </button>
            </Show>
            <Show when={allowCustom()}>{customField()}</Show>
            <div data-slot="question-footer-actions">
              <Tooltip
                placement="top"
                value={
                  <>
                    {advanceLabel()}
                    <span style={{ opacity: 0.6 }}>⏎</span>
                  </>
                }
              >
                <Button
                  variant={last() ? "submit" : "neutral"}
                  size="normal"
                  disabled={sending()}
                  onClick={next}
                  aria-label={advanceLabel()}
                  aria-keyshortcuts="Enter Meta+Enter Control+Enter"
                >
                  <span data-slot="question-advance-labels" aria-hidden="true">
                    <span data-slot="question-advance-label" data-active={!last()}>
                      {language.t("ui.common.next")}
                    </span>
                    <span data-slot="question-advance-label" data-active={last()}>
                      {lastLabel()}
                    </span>
                  </span>
                </Button>
              </Tooltip>
            </div>
          </>
        }
      >
        <div
          ref={(el) => (optionsRef = el)}
          id={options().length > 0 ? listID : undefined}
          data-slot="question-options"
          data-browsing={activeOption() !== undefined || undefined}
          data-scrollable
          role={options().length > 0 ? "listbox" : undefined}
          aria-multiselectable={multi() || undefined}
          aria-label={options().length > 0 ? question()?.question : undefined}
          aria-activedescendant={activeDescendant()}
          tabindex={options().length > 0 ? 0 : undefined}
          onFocus={(event) => {
            if (event.target === event.currentTarget && activeOption() === undefined) highlight(restingOption())
          }}
          onFocusOut={(event) => {
            const next = event.relatedTarget

            if (!(next instanceof Node && event.currentTarget.contains(next))) setActiveOption(undefined)
          }}
          inert={store.minimized}
          aria-hidden={store.minimized || optionsOff() ? "true" : undefined}
          classList={{ "pointer-events-none": hidden() > 0.1 }}
          onPointerMove={(event) => {
            if (!event.movementX && !event.movementY) return

            // The highlight follows the pointer, as in the model picker, but not while the answer field has focus: the
            // submit key there sends the typed answer, not the answer under the pointer.
            if (document.activeElement === customInput) return
            const row = event.target instanceof Element ? event.target.closest('[data-slot="question-option"]') : null
            const index = row instanceof HTMLDivElement ? optsRef.indexOf(row) : -1

            if (index >= 0 && index !== activeOption()) setActiveOption(index)
          }}
          style={{
            "max-height": hidden() > 0 ? `${Math.max(0, store.optionsHeight * (1 - hidden()))}px` : undefined,
            opacity: `${Math.max(0, Math.min(1, 1 - hidden()))}`,
            visibility: optionsOff() && store.minimized ? "hidden" : "visible",
          }}
        >
          <For each={options()}>
            {(opt, i) => (
              <Option
                id={optionID(i())}
                active={activeOption() === i()}
                multi={multi()}
                picked={picked(opt.value)}
                label={opt.label}
                description={opt.description}
                number={i() + 1}
                disabled={sending()}
                ref={(el) => (optsRef[i()] = el)}
                onClick={() => answer(i())}
              />
            )}
          </For>
        </div>
      </DockPrompt>
    </div>
  )
}

// Grow to fit the answer until the CSS height limit makes the field scroll.
function fitCustomAnswer(field: HTMLTextAreaElement) {
  field.style.height = "auto"
  field.style.height = `${field.scrollHeight}px`
}

// Measures the text before the caret in a hidden copy of the field, so wrapped lines count too.
function caretOnFirstLine(field: HTMLTextAreaElement) {
  // SAFETY: cloning a textarea returns a textarea.
  const probe = field.cloneNode() as HTMLTextAreaElement

  probe.removeAttribute("id")
  Object.assign(probe.style, {
    position: "absolute",
    visibility: "hidden",
    height: "auto",
    width: `${field.offsetWidth}px`,
  })
  field.parentElement?.append(probe)
  probe.value = field.value.slice(0, field.selectionStart)

  const before = probe.scrollHeight

  probe.value = ""

  const single = probe.scrollHeight

  probe.remove()

  return before <= single
}

function bounds(el: Element | null | undefined): DOMRect | undefined {
  if (!el) return undefined

  const rect = el.getBoundingClientRect()

  return rect.height >= 1 ? rect : bounds(el.parentElement)
}

import type { Locator } from "@playwright/test"
import { expect, test } from "../../lab/playwright/test"

const questionDock = (component: Locator) => component.locator('[data-component="session-question-dock"]')

test("selects answer text without picking or sending the answer", async ({ mount, page }) => {
  const component = await mount("session-question-dock--composer-fold", { args: { series: false } })
  const dock = questionDock(component)
  const wide = dock.getByRole("option", { name: /Wide/ })

  await expect(dock.getByRole("listbox")).toBeFocused()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))

  for (const slot of ["option-label", "option-description"]) {
    const text = wide.locator(`[data-slot="${slot}"] bdi`)
    await text.scrollIntoViewIfNeeded()
    const expected = await text.innerText()
    const box = await text.boundingBox()

    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + 1, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width - 1, box!.y + box!.height / 2, { steps: 12 })
    await page.mouse.up()
    await expect(component.locator("output")).toHaveText("Ready")
    await expect(wide).toHaveAttribute("aria-selected", "false")
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString().trim())).toBe(expected)
  }

  await wide.locator('[data-slot="option-description"] bdi').click({ modifiers: ["Shift"] })
  await expect(wide).toHaveAttribute("aria-selected", "false")
  await wide.locator('[data-slot="question-option-check"]').click()
  await expect(component.locator("output")).toHaveText('Answered locally: {"layout":"wide"}')
})

test("opens a URL in the question text without folding the dock", async ({ mount, page, context }) => {
  const url = "https://example.com/auth/cli/example"
  await context.route(url, (route) => route.fulfill({ body: "Package approval" }))
  const component = await mount("session-question-dock--link-prompt")
  const dock = questionDock(component)
  const link = dock.getByRole("link", { name: url, exact: true })

  await expect(link).toHaveAttribute("href", url)
  const popup = page.waitForEvent("popup")
  await link.click()
  await expect(await popup).toHaveURL(url)
  await expect(dock.getByRole("listbox")).toBeVisible()
})

test("MCP elicitation message and field descriptions link URLs", async ({ mount }) => {
  const component = await mount("app-current-session-surface--mcp-elicitation-request")
  const dock = component.locator('[data-component="dock-prompt"][data-kind="question"]')

  for (const url of ["https://example.com/releases/v2.4.0", "https://example.com/docs/release-notes"])
    await expect(dock.getByRole("link", { name: url, exact: true })).toHaveAttribute("href", url)
})

test("reveals the ends of a long answer list without moving the dock offscreen", async ({ mount, page }) => {
  await page.setViewportSize({ width: 960, height: 640 })
  const component = await mount("session-question-dock--long-list")
  const dock = questionDock(component)
  const list = dock.getByRole("listbox")
  const first = list.getByRole("option", { name: /All typography/ })
  const last = list.getByRole("option", { name: /Footer/ })
  const next = dock.getByRole("button", { name: "Next", exact: true })

  await expect(list).toBeFocused()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await expect.poll(() => list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await expect(last).not.toBeInViewport({ ratio: 1 })

  await list.press("End")
  await expect(list).toHaveAttribute("aria-activedescendant", (await last.getAttribute("id"))!)
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(dock).toBeInViewport({ ratio: 1 })

  await list.press("Home")
  await expect(list).toHaveAttribute("aria-activedescendant", (await first.getAttribute("id"))!)
  await expect(first).toBeInViewport({ ratio: 1 })

  const width = await next.evaluate((button) => button.getBoundingClientRect().width)
  await next.click()
  await expect(dock.getByRole("option", { name: "One pull request", exact: true })).toBeVisible()
  expect(
    await dock.getByRole("button", { name: "Send", exact: true }).evaluate((el) => el.getBoundingClientRect().width),
  ).toBe(width)
})

test.describe("on a 393x852 mobile viewport", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } })

  test("keeps navigation visible and scrolls long prompts and 12 options", async ({ mount, page }) => {
    const component = await mount("session-question-dock--long-prompt")
    const dock = questionDock(component)
    const dismiss = dock.getByRole("button", { name: "Dismiss", exact: true })
    const next = dock.getByRole("button", { name: "Next", exact: true })
    const list = dock.getByRole("listbox")
    const twelfth = list.getByRole("option", { name: /12\. Clean slate rebuild/ })

    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await expect(dismiss).toBeInViewport({ ratio: 1 })
    await expect(next).toBeInViewport({ ratio: 1 })
    await expect(list.getByRole("option")).toHaveCount(12)
    await expect(twelfth).not.toBeInViewport()
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    await expect(twelfth).toBeInViewport({ ratio: 1 })
    await expect(dismiss).toBeInViewport({ ratio: 1 })
    await expect(next).toBeInViewport({ ratio: 1 })

    // Tapping a single-choice answer advances without needing the Next button.
    await twelfth.tap()
    const send = dock.getByRole("button", { name: "Send", exact: true })
    const details = dock.locator('[data-slot="question-details"]')
    await expect(dock.getByRole("button", { name: "Question 2", exact: true })).toHaveAttribute("aria-current", "step")
    await expect.poll(() => details.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await details.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    await expect.poll(() => details.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await expect(dismiss).toBeInViewport({ ratio: 1 })
    await expect(send).toBeInViewport({ ratio: 1 })

    const last = list.getByRole("option", { name: /Export a diagnostic bundle/ })
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    // Fractional prompt heights can leave a fraction of a pixel of the row's bottom padding clipped.
    await expect(last).toBeInViewport({ ratio: 0.99 })
    await expect(send).toBeInViewport({ ratio: 1 })
  })
})

test("folds and unfolds immediately with reduced motion", async ({ mount, page }) => {
  const component = await mount("session-question-dock--composer-fold", { args: { series: false } })
  const dock = questionDock(component)
  await expect(dock.getByRole("listbox")).toBeFocused()
  await page.emulateMedia({ reducedMotion: "reduce" })
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce")

  // Read both heights in the same turn so an animated collapse can't satisfy this assertion after the fact.
  const heights = await dock.evaluate((root) => {
    const list = root.querySelector('[role="listbox"]')!
    const before = list.getBoundingClientRect().height
    root.querySelector<HTMLButtonElement>('button[aria-label="Minimize question"]')!.click()
    const folded = list.getBoundingClientRect().height
    root.querySelector<HTMLButtonElement>('button[aria-label="Restore question"]')!.click()
    return { before, folded, restored: list.getBoundingClientRect().height }
  })
  expect(heights.before).toBeGreaterThan(0)
  expect(heights.folded).toBe(0)
  expect(heights.restored).toBe(heights.before)
  await expect(dock.getByRole("listbox")).toBeFocused()
})

test.describe("question composer", () => {
  const mountComposer = async (mount: (id: string) => Promise<Locator>) => {
    const component = await mount("session-question-dock--composer-answer")
    const dock = questionDock(component)

    return {
      component,
      list: dock.getByRole("listbox"),
      field: dock.getByRole("textbox", { name: "Type your answer…", exact: true }),
      option: (name: string | RegExp) => dock.getByRole("option", { name }),
      dock,
    }
  }

  test("moves through the answers in the list and types in the field", async ({ mount, page }) => {
    const { component, dock, list, field, option } = await mountComposer(mount)

    const highlighted = async (name: string | RegExp) => {
      await expect(list).toBeFocused()
      await expect(list).toHaveAttribute("aria-activedescendant", (await option(name).getAttribute("id"))!)
    }

    await highlighted(/Focused/)
    await page.keyboard.press("ArrowUp")
    await highlighted(/Wide/)
    await page.keyboard.press("ArrowDown")
    await expect(field).toBeFocused()
    await expect(list).not.toHaveAttribute("aria-activedescendant")
    await page.keyboard.press("ArrowUp")
    await highlighted(/Wide/)
    await page.keyboard.press("Space")
    await expect(option(/Wide/)).toHaveAttribute("aria-selected", "true")

    await page.keyboard.press("Enter")
    await highlighted("Changed files")
    // Holding Space must not toggle the marked answer off again.
    await page.keyboard.down("Space")
    await page.keyboard.down("Space")
    await page.keyboard.up("Space")

    const terminal = await option("Terminal").boundingBox()

    await page.mouse.move(terminal!.x + 40, terminal!.y + 10)
    await page.mouse.move(terminal!.x + 60, terminal!.y + 12)
    await highlighted("Terminal")
    await page.keyboard.press("Space")
    await expect(option("Changed files")).toHaveAttribute("aria-selected", "true")
    await expect(option("Terminal")).toHaveAttribute("aria-selected", "true")

    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    await expect(field).toBeFocused()
    await page.keyboard.type("Notes")
    await expect(field).toHaveValue("Notes")

    await dock.getByRole("button", { name: "Question 6", exact: true }).click()
    await expect(field).toBeFocused()
    await page.keyboard.type("Nothing to review yet")
    await page.keyboard.press("Enter")
    await expect(component.locator("output")).toHaveText(
      'Answered locally: {"layout":"wide","details":["files","terminal","Notes"],"empty":"Nothing to review yet"}',
    )
  })

  test("answers with numbers in the list and types anything else into the field", async ({ mount, page }) => {
    const { dock, list, field, option } = await mountComposer(mount)

    const question = dock.locator('[data-slot="question-text"]')

    await expect(list).toBeFocused()
    await page.keyboard.press("2")
    await expect(question).toHaveText("Which supporting surfaces should remain visible?")

    await page.keyboard.press("2")
    await expect(option("Terminal")).toHaveAttribute("aria-selected", "true")
    await expect(question).toHaveText("Which supporting surfaces should remain visible?")

    await page.keyboard.press("a")
    await expect(field).toBeFocused()
    await expect(field).toHaveValue("a")
    await expect(option("Terminal")).toHaveAttribute("aria-selected", "true")

    await page.keyboard.type(" 2 columns")
    await expect(field).toHaveValue("a 2 columns")

    await dock.getByRole("button", { name: "Question 1", exact: true }).click()
    await expect(option(/Wide/)).toHaveAttribute("aria-selected", "true")

    await option(/Focused/).click()
    await expect(question).toHaveText("Which supporting surfaces should remain visible?")
  })

  test("sends the typed answer, not the answer under the pointer, from the field", async ({ mount, page }) => {
    const { component, dock, list, field, option } = await mountComposer(mount)

    await field.click()
    await page.keyboard.type("Keep my compact layout")

    const wide = await option(/Wide/).boundingBox()

    await page.mouse.move(wide!.x + 40, wide!.y + 10)
    await page.mouse.move(wide!.x + 60, wide!.y + 12)
    await expect(field).toBeFocused()
    await expect(list).not.toHaveAttribute("aria-activedescendant")
    await page.keyboard.press("ControlOrMeta+Enter")

    await dock.getByRole("button", { name: "Question 6", exact: true }).click()
    await page.keyboard.type("Nothing to review yet")
    await page.keyboard.press("Enter")
    await expect(component.locator("output")).toHaveText(
      'Answered locally: {"layout":"Keep my compact layout","empty":"Nothing to review yet"}',
    )
  })

  test("keeps the typed answer when Ctrl+Enter comes from the Next button while hovering a preset", async ({
    mount,
    page,
  }) => {
    const { component, dock, field, option } = await mountComposer(mount)

    await field.click()
    await page.keyboard.type("Keep my compact layout")
    await page.keyboard.press("Tab")
    await option(/Wide/).hover()
    await expect(dock.getByRole("button", { name: "Next", exact: true })).toBeFocused()
    await page.keyboard.press("ControlOrMeta+Enter")

    await dock.getByRole("button", { name: "Question 6", exact: true }).click()
    await page.keyboard.type("Nothing to review yet")
    await page.keyboard.press("Enter")
    await expect(component.locator("output")).toHaveText(
      'Answered locally: {"layout":"Keep my compact layout","empty":"Nothing to review yet"}',
    )
  })

  test("returns Up from the first line of a typed answer to the answers", async ({ mount, page }) => {
    const { list, field, option } = await mountComposer(mount)

    await field.click()
    await page.keyboard.type("First line")
    await page.keyboard.press("Shift+Enter")
    await page.keyboard.type("Second line")
    await page.keyboard.press("ArrowUp")
    await expect(field).toBeFocused()
    await page.keyboard.press("ArrowUp")
    await expect(list).toBeFocused()
    await expect(list).toHaveAttribute("aria-activedescendant", (await option(/Wide/).getAttribute("id"))!)
  })

  test("keeps a typed answer when another is picked and unchecks it from the keyboard", async ({ mount, page }) => {
    const { component, dock, field, option } = await mountComposer(mount)

    const mark = (role: "radio" | "checkbox") => dock.getByRole(role, { name: "Type your answer…", exact: true })

    await field.click()
    await page.keyboard.type("Later")
    await expect(mark("radio")).toHaveAttribute("aria-checked", "true")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("Space")
    await expect(option(/Focused/)).toHaveAttribute("aria-selected", "true")
    await expect(field).toHaveValue("Later")
    await expect(mark("radio")).toHaveAttribute("aria-checked", "false")

    await page.keyboard.press("Enter")
    await page.keyboard.press("Space")
    await field.click()
    await page.keyboard.type("Notes")
    await page.keyboard.press("Shift+Tab")
    await expect(mark("checkbox")).toBeFocused()
    await page.keyboard.press("Space")
    await expect(mark("checkbox")).toHaveAttribute("aria-checked", "false")
    await expect(field).toHaveValue("Notes")

    await dock.getByRole("button", { name: "Question 6", exact: true }).click()
    await page.keyboard.type("Nothing to review yet")
    await page.keyboard.press("Enter")
    await expect(component.locator("output")).toHaveText(
      'Answered locally: {"layout":"focused","details":["files"],"empty":"Nothing to review yet"}',
    )
  })

  test("checks required and fixed answers before moving on and sending", async ({ mount, page }) => {
    const component = await mount("session-question-dock--composer-checks")

    const dock = questionDock(component)

    const field = dock.getByRole("textbox", { name: "Type your answer…", exact: true })

    const problem = dock.locator('[data-slot="question-problem"]')

    const question = dock.locator('[data-slot="question-text"]')

    await field.click()
    await page.keyboard.press("Enter")
    await expect(problem).toHaveText("Answer this question to continue")
    await expect(question).toHaveText("Which layout should the session use?")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("1")
    await expect(problem).toHaveCount(0)

    await expect(question).toHaveText("Which panels should stay open?")
    await expect(field).toHaveCount(0)
    await page.keyboard.press("Space")
    await page.keyboard.press("Enter")
    await expect(problem).toHaveText("Choose at least 2 answers")

    await dock.getByRole("button", { name: "Question 3", exact: true }).click()
    await field.click()
    await page.keyboard.press("Enter")
    await expect(question).toHaveText("Which panels should stay open?")
    await expect(problem).toHaveText("Choose at least 2 answers")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Space")
    await expect(problem).toHaveCount(0)

    await dock.getByRole("button", { name: "Question 3", exact: true }).click()
    await page.keyboard.press("Enter")
    await expect(component.locator("output")).toHaveText(
      'Answered locally: {"layout":"focused","panels":["files","terminal"]}',
    )
  })

  test("ignores Cmd/Ctrl+Enter that sends a chat draft as a question arrives", async ({ mount, page }) => {
    const { component, dock, list } = await mountComposer(mount)

    const question = dock.locator('[data-slot="question-text"]')

    const text = await question.innerText()

    await component.getByRole("button", { name: "Reset", exact: true }).focus()
    await page.keyboard.press("Enter")
    await expect(list).toBeFocused()
    await page.keyboard.press("ControlOrMeta+Enter")
    await expect(question).toHaveText(text)
    await expect(component.locator("output")).not.toHaveText(/Answered/)
  })

  test("folds to its header from a header click, and its dashes and × keep their own clicks", async ({
    mount,
    page,
  }) => {
    const component = await mount("session-question-dock--composer-fold")

    const dock = questionDock(component)

    const list = dock.getByRole("listbox")

    const question = dock.locator('[data-slot="question-text"]')

    await expect(list).toBeFocused()
    const fold = dock.getByRole("button", { name: "Minimize question", exact: true })

    await question.click()
    await expect(dock).toHaveAttribute("data-minimized", "true")
    await expect(dock.getByRole("button", { name: "Restore question", exact: true })).toBeFocused()
    await expect(fold).toHaveCount(0)
    await expect(list).toBeHidden()
    await expect(dock.getByRole("textbox", { name: "Type your answer…", exact: true })).toBeHidden()
    await expect(component.locator('[data-component="composer-editor"]')).toBeHidden()

    await page.keyboard.press("Enter")
    await expect(dock).not.toHaveAttribute("data-minimized")
    await expect(fold).toHaveAttribute("aria-expanded", "true")
    await expect(list).toBeFocused()

    const text = await question.innerText()

    await dock.getByRole("button", { name: "Question 2", exact: true }).click()
    await expect(question).not.toHaveText(text)
    await expect(dock).not.toHaveAttribute("data-minimized")

    const box = await question.boundingBox()

    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + 1, box!.y + 8)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + 8, { steps: 8 })
    await page.mouse.up()
    await expect(dock).not.toHaveAttribute("data-minimized")

    // Folded, a dash switches the question the header shows, and the question stays folded.
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await question.click()
    await expect(dock).toHaveAttribute("data-minimized", "true")

    const third = dock.getByRole("button", { name: "Question 3", exact: true })

    await third.click()
    await expect(third).toHaveAttribute("aria-current", "step")
    await expect(dock).toHaveAttribute("data-minimized", "true")
    await expect(third).toBeFocused()
    await expect(question).not.toHaveText(text)

    await question.click()
    await expect(dock).not.toHaveAttribute("data-minimized")

    await dock.getByRole("button", { name: "Dismiss", exact: true }).click()
    await expect(component.locator("output")).toHaveText("Dismissed the question locally")
  })

  test("folds a single question from its chevron, and a button beside × unfolds it", async ({ mount }) => {
    const component = await mount("session-question-dock--composer-fold", { args: { series: false } })

    const dock = questionDock(component)

    const fold = dock.locator('[data-slot="question-fold-toggle"]')

    await expect(dock.getByRole("listbox")).toBeFocused()
    await fold.hover()
    await expect(fold).toHaveCSS("opacity", "1")
    await fold.click()
    await expect(dock).toHaveAttribute("data-minimized", "true")

    // Folded, a visible button beside × unfolds the question.
    const restore = dock.getByRole("button", { name: "Restore question", exact: true })

    await expect(restore).toBeVisible()
    await expect(restore).toHaveAttribute("aria-expanded", "false")
    await expect(restore).toBeFocused()

    await restore.click()
    await expect(dock).not.toHaveAttribute("data-minimized")
    await expect(dock.getByRole("listbox")).toBeFocused()
  })

  test("leaves the field with Escape, then dismisses and gives focus back to the chat draft", async ({
    mount,
    page,
  }) => {
    const { component, dock, list, field } = await mountComposer(mount)

    await field.click()
    await page.keyboard.type("Later")
    await page.keyboard.press("Escape")
    await expect(list).toBeFocused()
    await expect(field).toHaveValue("Later")
    await expect(dock).toBeVisible()

    await page.keyboard.press("Escape")
    await expect(component.locator("output")).toHaveText("Dismissed the question locally")
    await expect(component.locator('[data-component="composer-editor"]')).toBeFocused()
  })
})

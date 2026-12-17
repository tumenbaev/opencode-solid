import type { Locator, Page } from "@playwright/test"
import { expect, test } from "../../lab/playwright/test"

const part = (timeline: Locator, id: string) =>
  timeline.locator(`[data-component="tool-part-wrapper"][data-timeline-part-id="${id}"]`)
const readGroup = (timeline: Locator, id: string) =>
  timeline.locator(`[data-component="read-tool-group"][data-timeline-part-ids="${id}"]`)
const subagent = '[data-slot="timeline-event-item"][data-kind="subagent"]'

async function flatCodeMode(page: Page, scenario: "mcp-tools" | "many-calls" | "errors") {
  const lab =
    scenario === "mcp-tools" ? "codemode-flattened-scenarios--scenarios" : "codemode-captured-states--captured"
  await page.goto(`/?id=${lab}&scenario=${scenario}&preset=everything&flatten=off`)
  return page.locator('[data-component="session-timeline"]')
}

// Moved from packages/app/e2e/regression/session-timeline-projection.spec.ts
test("renders every admitted tool family and hides timeline-only exclusions", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "workflow" } })

  await expect(readGroup(timeline, "tool_family_read")).toBeVisible()
  for (const id of ["glob", "grep", "list", "webfetch", "websearch", "shell", "question", "skill", "custom"]) {
    await expect(part(timeline, `tool_family_${id}`), id).toBeVisible()
  }
  await expect(timeline.locator(subagent)).toHaveText(/^Started\s*Explore Agent\s*Inspect timeline$/)

  const files = timeline.locator(
    '[data-timeline-part-ids="tool_family_edit,tool_family_write,tool_family_write_extra,tool_family_patch"]',
  )

  await expect(files).toBeVisible()
  await expect(files.locator('[data-scope="apply-patch"]')).toHaveCount(1)
  await expect(files.locator('[data-slot="apply-patch-filename"]')).toHaveText(["a.ts", "new.ts", "extra.ts"])
  await expect(files.locator('[data-slot="basic-tool-tool-title"]')).toHaveCount(0)
  await expect(files.locator('[data-scope="apply-patch"] button')).toHaveCount(3)
  await expect(files.locator('[data-scope="apply-patch"] button[aria-expanded="false"]')).toHaveCount(3)
  await expect(timeline.locator('[data-timeline-part-id="tool_family_todo"]')).toHaveCount(0)
})

// Moved from packages/app/e2e/regression/session-timeline-tool-projection.spec.ts
test("renders every tool error outcome without leaking hidden tools", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "failures" } })
  const names = ["shell", "edit", "write", "patch", "webfetch", "websearch", "skill", "mcp_probe", "question_transport"]
  await expect(timeline.locator('[data-kind="tool-error-card"]')).toHaveCount(names.length)
  for (const name of names) {
    const card = part(timeline, `tool_error_${name}`).locator('[data-kind="tool-error-card"]')
    await expect(card.getByRole("button")).toHaveAccessibleName(/Failed$/)
    await expect(card.getByRole("button")).toHaveAttribute("aria-expanded", "false")
  }
  const transport = part(timeline, "tool_error_question_transport")
  await transport.getByRole("button").click()
  await expect(transport.getByText("Question transport failed", { exact: true })).toBeVisible()
  await expect(timeline.locator(subagent)).toHaveText(/^Failed\s*Explore Agent\s*Fail subagent$/)

  const dismissed = part(timeline, "tool_error_question_dismissed")
  await expect(dismissed.getByText("Questions dismissed", { exact: true })).toBeVisible()
  await expect(dismissed.getByRole("button")).toHaveCount(0)
  await expect(timeline.locator('[data-timeline-part-id="tool_error_todo"]')).toHaveCount(0)
  await expect(timeline.getByText("Hidden todo failure", { exact: true })).toHaveCount(0)
  await expect(timeline.locator('[data-timeline-row="AssistantPart"]')).toHaveCount(names.length + 2)
})

test("flattens a failed script's calls and keeps the runtime error on the failed call", async ({ mount }) => {
  const timeline = await mount("current-session-terminal-work--execute-failed")
  const failed = part(timeline, "tool_execute_failed_url:call:0")
  const call = failed.getByRole("button", { name: "browser.tabs.open Failed", exact: true })
  const error = failed.getByText(
    /The connected server must be able to reach the address; localhost refers to that server\./,
  )
  await expect(part(timeline, "tool_execute_failed_url")).toHaveCount(0)
  await expect(part(timeline, "tool_execute_failed_url:error")).toHaveCount(0)
  await expect(call).toHaveAttribute("aria-expanded", "false")
  await expect(error).toBeHidden()
  await call.click()
  await expect(call).toHaveAttribute("aria-expanded", "true")
  await expect(error).toBeVisible()
  await expect(part(timeline, "tool_execute_failed_screenshot:call:0")).toContainText("browser.tabs.open")
  await expect(part(timeline, "tool_execute_failed_screenshot:call:1")).toContainText("browser.wait")
  await expect(part(timeline, "tool_execute_failed_screenshot:call:2").getByRole("button")).toHaveAccessibleName(
    "browser.screenshot Failed",
  )
})

// Moved from packages/app/e2e/regression/session-timeline-tool-projection.spec.ts
test("transitions shell and question through running error outcomes", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "transition" } })
  const shell = timeline.locator('[data-timeline-part-id="tool_transition_shell"]')
  const question = timeline.locator('[data-timeline-part-id="tool_transition_question"]')
  await expect(shell).toBeVisible()
  await expect(question).toHaveCount(0)
  await timeline.getByRole("button", { name: "Fail running tools" }).click()
  await expect(shell.locator('[data-kind="tool-error-card"]')).toBeVisible()
  await expect(shell).toContainText("Command exited 1")
  await expect(question).toContainText(/dismissed/i)
})

// Moved from packages/app/e2e/regression/session-timeline-tool-projection.spec.ts
test("shows the query with a consistent label for each web search provider", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "providers" } })
  for (const provider of ["parallel", "exa", "generic"]) {
    const tool = part(timeline, `tool_search_${provider}`)
    await expect(tool.locator('[data-slot="basic-tool-tool-title"]')).toContainText("Search web")
    await expect(tool.locator('[data-slot="basic-tool-tool-subtitle"]')).toHaveText(provider)
  }
})

// Moved from packages/app/e2e/regression/session-timeline-tool-projection.spec.ts
test("labels grouped file searches with their patterns and match counts", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "results" } })
  const group = timeline.locator('[data-component="collapsed-tool-group"]')
  await group.getByRole("button", { name: "Explored 1 file, 2 searches" }).click()
  const items = group.locator('[data-slot="context-tool-group-item"]')
  await expect(items).toHaveText([
    /Glob.*pattern=\*\*\/\*\.ts.*1 match/,
    /Grep.*pattern=value.*12 matches/,
    /Read.*a\.ts/,
  ])
})

// Moved from packages/app/e2e/regression/session-timeline-tool-projection.spec.ts
test("labels read tools from their path input", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "read" } })
  const read = readGroup(timeline, "prt_read_path")
  await expect(read.locator('[data-slot="basic-tool-tool-title"]')).toContainText("Read")
  await expect(read.getByText("a.ts", { exact: true })).toBeVisible()
})

// Moved from packages/app/e2e/regression/session-timeline-tool-projection.spec.ts
test("labels skill tools from IDs and result metadata", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "skills" } })
  for (const [id, name] of [
    ["tool_skill_id", "frontend-design"],
    ["tool_skill_name", "OpenCode"],
  ]) {
    const loaded = part(timeline, id).locator('[data-component="tool-loaded-item"]')
    await expect(loaded).toHaveAttribute("aria-label", `Loaded ${name} skill`)
    await expect(loaded).toHaveCSS("line-height", "16px")
    await expect(loaded.locator('[data-slot="tool-loaded-label"]')).toHaveText("Loaded")
    await expect(loaded.locator('[data-slot="tool-loaded-kind"]')).toHaveText("skill")
    await expect(loaded.locator('[data-component="text-shimmer"]')).toHaveAttribute("aria-label", name)
  }
})

// Moved from packages/app/e2e/regression/session-timeline-reducer-projection.spec.ts
test("groups collapsed activity until visible text separates the stack", async ({ page }) => {
  await page.goto("/?id=codemode-captured-states--captured&scenario=interleaved&preset=compact")
  const timeline = page.locator('[data-component="session-timeline"]')
  const rows = timeline.locator('[data-timeline-row="AssistantPart"]')
  await expect(rows).toHaveCount(8)
  await expect(timeline.locator('[data-component="collapsed-tool-group"]')).toHaveCount(4)
  await expect(rows.nth(0).getByRole("button")).toHaveAccessibleName("Ran 3 commands · 2 reads")
  await expect(
    rows.nth(1).getByText("Starting with the constant and a small util module.", { exact: true }),
  ).toBeVisible()
  await expect(rows.nth(2).getByRole("button")).toHaveAccessibleName("Edited 7 files · 2 commands, 1 read")
  await expect(rows.nth(0)).toHaveAttribute("data-timeline-gap", "m")
  await expect(rows.nth(1)).toHaveAttribute("data-timeline-gap", "m")
})

// Moved from packages/app/e2e/regression/session-timeline-projection.spec.ts
test("combines adjacent edit calls and repeated files into one group", async ({ mount }) => {
  const timeline = await mount("current-session-file-changes--changing-files", { args: { scenario: "repeated" } })
  const group = timeline.locator('[data-timeline-part-ids="tool_grouped_edit_first,tool_grouped_edit_second"]')
  await expect(group.locator('[data-slot="apply-patch-filename"]')).toHaveText(["first.ts"])
  await expect(group.locator('[data-scope="apply-patch"] button')).toContainText("+2")
  await expect(group.locator('[data-scope="apply-patch"] button')).toHaveAttribute("aria-expanded", "true")
})

test("opens a Script card's code and output from its View code action", async ({ mount, page }) => {
  const timeline = await mount("current-session-terminal-work--execute-many-calls")
  const script = part(timeline, "tool_execute_many_calls")
  await expect(script.locator('[data-component="script-tool-row"]')).toContainText("75 reads")
  await expect(script.locator('[data-slot="execute-tool-call"]')).toHaveCount(0)
  await script.getByRole("button", { name: "View code" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: "Execute" })).toBeVisible()
  await expect(dialog).toContainText("Completed")
  await expect(dialog).toContainText('files.filter((file) => Bun.file(file).name?.endsWith("machine.ts")).length')
  await expect(dialog.getByText("48", { exact: true })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Copy code" })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Copy output" })).toBeVisible()
})

test("wraps execute details code, pads it evenly, and starts line numbers near the block edge", async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 720 })
  const timeline = await flatCodeMode(page, "mcp-tools")
  const tool = part(timeline, "exec_mcp_multi")
  await tool.hover()
  await tool.getByRole("button", { name: "View code" }).click()
  const source = page
    .getByRole("dialog")
    .locator('[data-slot="execute-details-section"]', { hasText: /^Code/ })
    .locator('[data-slot="execute-details-source"]')
  await page.evaluate(() => document.fonts.ready)
  await expect(source.locator("[data-column-number]").first()).toBeVisible()

  const layout = await source.evaluate((element) => {
    const root = element.querySelector("diffs-container")!.shadowRoot!
    const code = root.querySelector<HTMLElement>("[data-code]")!
    const number = root.querySelector("[data-line-number-content]")!
    const lines = [...root.querySelectorAll("[data-line]")].map((line) => line.getBoundingClientRect())
    const box = element.getBoundingClientRect()

    return {
      paddingTop: lines[0].top - box.top,
      paddingBottom: box.bottom - lines.at(-1)!.bottom,
      // A horizontally scrolling block reserves a scrollbar track under a single line.
      overflow: code.scrollWidth - code.clientWidth,
      numberStart: number.getBoundingClientRect().left - box.left,
      wraps: lines.some((line) => line.height > lines.at(-1)!.height),
    }
  })

  expect(layout.overflow).toBe(0)
  expect(layout.numberStart).toBe(12)
  expect(layout.paddingTop).toBe(4)
  expect(layout.paddingBottom).toBe(4)
  expect(layout.wraps).toBe(true)
})

test("reveals the View code action while hovering anywhere over the execution", async ({ page }) => {
  const timeline = await flatCodeMode(page, "mcp-tools")
  const tool = part(timeline, "exec_mcp_multi")
  const action = tool.locator('[data-slot="basic-tool-action"]')
  await page.mouse.move(0, 0)
  await expect(action).toHaveCSS("opacity", "0")

  // The calls sit below the header, so hovering them proves the whole tool reveals the action.
  await tool.locator('[data-slot="execute-tool-call"]').filter({ hasText: "browser.evaluate" }).hover()
  await expect(action).toHaveCSS("opacity", "1")

  await page.mouse.move(0, 0)
  await expect(action).toHaveCSS("opacity", "0")
})

test("keeps long execute calls inside the tool and shows the script output", async ({ page }) => {
  await page.setViewportSize({ width: 660, height: 720 })
  const timeline = await flatCodeMode(page, "mcp-tools")
  const tool = part(timeline, "exec_mcp_multi")
  const calls = tool.locator('[data-component="execute-tool-calls"]')
  const rows = calls.locator('[data-slot="execute-tool-call"]')
  await expect(rows).toHaveText([
    /anomaly_slack\.slack_search_public/,
    /browser\.evaluate/,
    /agent-canvas\.add_images/,
    /artifacts\.read/,
    /Output\s*4 lines/,
  ])

  // The script output stays collapsed until its row is expanded.
  const result = calls.locator('[data-slot="bash-result"]')
  const output = rows.filter({ hasText: "Output" })
  await expect(result).toHaveCount(0)
  const top = await rows.first().evaluate((element) => element.getBoundingClientRect().top)
  await output.click()
  await expect(output).toHaveAttribute("aria-expanded", "true")
  await expect(result).toContainText('"title": "Lab"')
  // Opening the output must not move the rows above it.
  expect(await rows.first().evaluate((element) => element.getBoundingClientRect().top)).toBe(top)

  const overflow = await tool.evaluate((element) => {
    const calls = element.querySelector('[data-component="execute-tool-calls"]')

    if (!calls) return Number.NaN

    return calls.getBoundingClientRect().right - element.getBoundingClientRect().right
  })

  expect(overflow).toBeLessThanOrEqual(0)
})

test("lists a long script's latest calls and reveals earlier ones on request", async ({ page }) => {
  const timeline = await flatCodeMode(page, "many-calls")
  const tool = part(timeline, "call_many_calls")
  const rows = tool.locator('[data-slot="execute-tool-call"]:not([data-kind="output"])')
  await expect(rows).toHaveCount(10)
  await expect(rows).toHaveText(Array.from({ length: 10 }, () => /read.*notes\.md/))

  await tool.getByRole("button", { name: "+75 more", exact: true }).click()
  await expect(rows).toHaveCount(60)

  // The last reveal removes the button, so focus moves on to the first call instead of the page.
  const more = tool.getByRole("button", { name: "+25 more", exact: true })
  await more.press("Enter")
  await expect(rows).toHaveCount(85)
  await expect(more).toHaveCount(0)
  await expect(rows.first()).toBeFocused()
})

test("opens execute rows while a text field elsewhere keeps its selection", async ({ page }) => {
  const timeline = await flatCodeMode(page, "mcp-tools")
  const tool = part(timeline, "exec_mcp_multi")
  const output = tool.locator('[data-slot="execute-tool-call"][data-kind="output"]')
  const item = tool.locator('[data-slot="execute-tool-call-item"]', { hasText: "browser.evaluate" })
  const call = item.locator('[data-slot="execute-tool-call"]')
  await expect(call).toHaveAttribute("aria-expanded", "false")
  await expect(output).toHaveAttribute("aria-expanded", "false")

  // As in the app: its shell makes the rows non-selectable, so a press on one clears no selection, and a field such
  // as the browser's address keeps the text it selected after focus leaves it.
  await timeline.evaluate((root) => {
    const field = document.createElement("input")
    field.setAttribute("aria-label", "Address")
    field.value = "https://alpha.example/"
    field.style.userSelect = "text"
    root.style.userSelect = "none"
    root.prepend(field)
  })
  await timeline.getByRole("textbox", { name: "Address" }).selectText()

  await output.click()
  await expect(output).toHaveAttribute("aria-expanded", "true")
  await call.click()
  await expect(call).toHaveAttribute("aria-expanded", "true")
  const input = item.locator('[data-slot="execute-tool-call-input"]')
  await expect(input.getByText("document.title", { exact: true })).toBeVisible()
  // The rows opened under the field's selection, not because a press cleared it.
  expect(await timeline.evaluate(() => window.getSelection()?.toString())).toBe("https://alpha.example/")
})

test("keeps an execute row closed when the press selects its text", async ({ page }) => {
  const timeline = await flatCodeMode(page, "mcp-tools")
  const row = part(timeline, "exec_mcp_multi")
    .locator('[data-slot="execute-tool-call"]')
    .filter({ hasText: "browser.evaluate" })
  const label = row.getByText("browser.evaluate", { exact: true })
  await label.scrollIntoViewIfNeeded()
  const name = await label.boundingBox()

  if (!name) throw new Error("The execute call has no name to select")
  await page.mouse.move(name.x + 1, name.y + name.height / 2)
  await page.mouse.down()
  await page.mouse.move(name.x + name.width - 1, name.y + name.height / 2, { steps: 4 })
  await page.mouse.up()

  expect(await timeline.evaluate(() => window.getSelection()?.toString())).not.toBe("")
  await expect(row).toHaveAttribute("aria-expanded", "false")
})

test("shows a failed execution's error in place of its output", async ({ page }) => {
  const timeline = await flatCodeMode(page, "errors")
  await part(timeline, "call_errors").getByRole("button", { name: "View code" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Failed")
  await expect(dialog).toContainText("boom after changes")
  await expect(dialog.getByRole("button", { name: "Copy error" })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Copy output" })).toHaveCount(0)
})

import { expect, test } from "../../lab/playwright/test"

const commands = "current-session-terminal-work--terminal-commands"
const conversation = "current-session-timeline-rows--conversation"
const groupSelector = '[data-component="collapsed-tool-group"]'
const toolSelector = '[data-timeline-part-id="tool_shell_lifecycle"]'
const thinkingSelector = '[data-timeline-row="Thinking"]'

for (const [tool, title] of [
  ["shell", /^Shell\b/],
  ["execute", /^Script\b/],
] as const) {
  for (const open of [false, true]) {
    test(`keeps ${tool} in the same ${open ? "open" : "closed"} group through execution`, async ({ mount }) => {
      const timeline = await mount(commands, { args: { existingGroup: true, grouped: true, tool } })
      const group = timeline.locator(groupSelector)
      const trigger = group.getByRole("button", { name: /^(Explored|Ran) / })
      await expect(group).toHaveAttribute("data-timeline-part-ids", "tool_context_lifecycle")
      await expect(trigger).toHaveAccessibleName("Explored 1 file")
      await expect(trigger).toHaveAttribute("aria-expanded", "false")
      await trigger.click()
      await expect(trigger).toHaveAttribute("aria-expanded", "true")
      if (!open) await trigger.click()
      await expect(trigger).toHaveAttribute("aria-expanded", String(open))
      const original = await group.elementHandle()

      for (const action of ["Start tool", "Complete input", "Run command", "Complete command"]) {
        await timeline.getByRole("button", { name: action, exact: true }).click()
        await expect(group).toHaveAttribute("data-timeline-part-ids", "tool_context_lifecycle,tool_shell_lifecycle")
        await expect(trigger).toHaveAccessibleName("Ran 1 command · 1 read")
        await expect(timeline.locator('[data-timeline-row="AssistantPart"]')).toHaveCount(1)
        await expect(trigger).toHaveAttribute("aria-expanded", String(open))
        expect(await original!.evaluate((node) => node.isConnected)).toBe(true)

        if (open) await expect(group.locator(toolSelector).getByRole("button", { name: title })).toBeVisible()
        else await expect(timeline.locator(toolSelector)).toBeHidden()
      }

      if (!open) await trigger.click()
      await expect(group.locator(toolSelector).getByRole("button", { name: title })).toBeVisible()
    })
  }
}

for (const open of [false, true]) {
  test(`keeps a subagent launch separate from the ${open ? "open" : "closed"} tool group`, async ({ mount }) => {
    const timeline = await mount(commands, {
      args: { existingGroup: true, grouped: true, tool: "subagent" },
    })
    const group = timeline.locator(groupSelector)
    const trigger = group.getByRole("button", { name: "Explored 1 file" })
    const subagent = timeline.locator('[data-component="timeline-subagent"]')
    if (open) await trigger.click()

    for (const action of ["Start tool", "Complete input", "Run command", "Complete command"]) {
      await timeline.getByRole("button", { name: action, exact: true }).click()
      await expect(group).toHaveAttribute("data-timeline-part-ids", "tool_context_lifecycle")
      await expect(trigger).toHaveAttribute("aria-expanded", String(open))

      if (action === "Start tool" || action === "Complete input") {
        await expect(subagent).toHaveCount(0)
      } else {
        await expect(group.locator('[data-component="timeline-subagent"]')).toHaveCount(0)
        await expect(subagent.getByText("Started", { exact: true })).toBeVisible()
        await expect(subagent.getByText("Inspect lifecycle", { exact: true })).toBeVisible()
      }
    }
  })
}

for (const expanded of [false, true]) {
  // Moved from packages/app/e2e/regression/session-timeline-lifecycle-state.spec.ts
  test(`preserves shell user intent from an initially ${expanded ? "expanded" : "collapsed"} disclosure`, async ({
    mount,
  }) => {
    const timeline = await mount(commands, { args: { expanded } })
    const tool = timeline.locator(toolSelector)
    const trigger = tool.getByRole("button", { name: /^Shell\b/ })
    const output = tool.locator('[data-slot="bash-result"]')

    await expect(trigger).toHaveAttribute("aria-expanded", String(expanded))
    await trigger.click()
    await expect(trigger).toHaveAttribute("aria-expanded", String(!expanded))
    await timeline.getByRole("button", { name: "Update output" }).click()
    await expect(trigger).toHaveAttribute("aria-expanded", String(!expanded))
    if (!expanded) await expect(output).toContainText("line 6")
    await timeline.getByRole("button", { name: "Append sibling" }).click()
    await expect(timeline.getByText("Sibling content", { exact: true })).toBeVisible()
    await expect(trigger).toHaveAttribute("aria-expanded", String(!expanded))
    await timeline.getByRole("button", { name: "Mark session busy" }).click()
    await expect(trigger).toHaveAttribute("aria-expanded", String(!expanded))
    await timeline.getByRole("button", { name: "Mark session idle" }).click()
    await expect(trigger).toHaveAttribute("aria-expanded", String(!expanded))

    if (expanded) {
      await expect(output).toBeHidden()
      await trigger.click()
      await expect(output).toContainText("line 6")
    }
  })
}

// Moved from packages/app/e2e/regression/session-timeline-lifecycle-state.spec.ts
test("transitions a streaming shell from writing through command execution", async ({ mount }) => {
  const timeline = await mount(commands, { args: { streaming: true } })
  const tool = timeline.locator(toolSelector)
  const trigger = tool.getByRole("button", { name: /^Shell\b/ })
  const shimmer = trigger.locator('[data-component="text-shimmer"][aria-label="Shell"]')

  await expect(shimmer).toHaveAttribute("data-active", "true")
  await expect(trigger.getByText("Writing command…", { exact: true })).toBeVisible()
  await timeline.getByRole("button", { name: "Complete input" }).click()
  await expect(shimmer).toHaveAttribute("data-active", "true")
  await expect(trigger.getByText("printf ready", { exact: true })).toBeVisible()
  await expect(trigger).not.toContainText("Writing command…")

  await timeline.getByRole("button", { name: "Run command" }).click()
  await expect(shimmer).toHaveAttribute("data-active", "true")
  await expect(trigger).toContainText("printf ready")
  await expect(trigger).not.toContainText("Writing command…")

  await timeline.getByRole("button", { name: "Complete command" }).click()
  await expect(shimmer).toHaveAttribute("data-active", "false")
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expect(trigger).toContainText("printf ready")
  await trigger.click()
  await expect(tool.locator('[data-slot="bash-result"]')).toContainText("line 3")
})

// Moved from packages/app/e2e/regression/session-timeline-lifecycle-state.spec.ts
test("expands a running shell and keeps it open when the command finishes", async ({ mount }) => {
  const timeline = await mount(commands, { args: { streaming: true } })
  await timeline.getByRole("button", { name: "Run command" }).click()
  const tool = timeline.locator(toolSelector)
  const trigger = tool.getByRole("button", { name: /^Shell\b/ })
  const output = tool.locator('[data-slot="bash-result"]')

  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expect(trigger).toContainText("printf ready")
  await trigger.click()
  await expect(trigger).toHaveAttribute("aria-expanded", "true")
  await expect(output).toContainText("still running")

  await timeline.getByRole("button", { name: "Complete command" }).click()
  await expect(trigger).toHaveAttribute("aria-expanded", "true")
  await expect(output).toContainText("line 3")
  await expect(output).not.toContainText("still running")
})

// Moved from packages/app/e2e/regression/session-timeline-lifecycle-state.spec.ts
for (const open of [false, true]) {
  test(`keeps ${open ? "expanded" : "collapsed"} thought intent while a shell runs and after the turn settles`, async ({
    mount,
  }) => {
    const timeline = await mount(conversation, { args: { scenario: "hidden" } })
    const live = timeline.locator(thinkingSelector)
    const reasoning = timeline.locator('[data-timeline-part-ids="msg_hidden_reasoning_lifecycle:reasoning:0"]')
    const heading = reasoning.getByRole("heading", { name: "Inspecting stability", exact: true })
    const thought = reasoning.getByRole("button", { name: "Thought", exact: true })
    const thinking = live.getByRole("button", { name: "Thinking", exact: true })
    await expect(thinking).toHaveAttribute("aria-expanded", "false")
    await expect(heading).toBeHidden()
    await thinking.click()
    await expect(heading).toBeVisible()
    if (!open) await thinking.click()
    await expect(thinking).toHaveAttribute("aria-expanded", String(open))

    await timeline.getByRole("button", { name: "Start shell" }).click()
    const shell = timeline.locator('[data-timeline-part-id="tool_hidden_reasoning_shell"]')
    await expect(shell.getByRole("button", { name: /^Shell\b/ })).toContainText("printf done")
    await expect(live).toHaveCount(0)
    await expect(thought).toHaveAttribute("aria-expanded", String(open))
    if (open) await expect(heading).toBeVisible()
    else await expect(heading).toBeHidden()

    await timeline.getByRole("button", { name: "Finish session" }).click()
    await expect(live).toHaveCount(0)
    await expect(thought).toHaveAttribute("aria-expanded", String(open))
    if (open) await expect(heading).toBeVisible()
    else await expect(heading).toBeHidden()

    await thought.click()
    await expect(thought).toHaveAttribute("aria-expanded", String(!open))
    if (open) await expect(heading).toBeHidden()
    else await expect(heading).toBeVisible()
  })
}

// Moved from packages/app/e2e/regression/session-timeline-lifecycle-state.spec.ts
test("does not infer Thinking from busy, retry, or recovery without reasoning", async ({ mount }) => {
  const timeline = await mount(conversation, { args: { scenario: "retry" } })
  const thinking = timeline.locator(thinkingSelector)
  const retry = timeline.locator('[data-timeline-row="Retry"]')
  await expect(timeline.locator('[data-timeline-row="UserMessage"]')).toBeVisible()
  await expect(thinking).toHaveCount(0)
  await expect(timeline.locator('[data-timeline-row="TurnDiff"]')).toHaveCount(0)
  await timeline.getByRole("button", { name: "Retry request" }).click()
  await expect(retry).toBeVisible()
  await expect(thinking).toHaveCount(0)
  await timeline.getByRole("button", { name: "Recover request" }).click()
  await expect(retry).toHaveCount(0)
  await expect(thinking).toHaveCount(0)
  await timeline.getByRole("button", { name: "Finish response" }).click()
  await expect(thinking).toHaveCount(0)
  await expect(timeline.getByText("Recovered response", { exact: true })).toBeVisible()
})

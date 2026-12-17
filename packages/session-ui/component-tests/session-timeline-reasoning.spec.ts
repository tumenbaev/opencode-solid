import { expect, test } from "../../lab/playwright/test"
import type { Locator } from "@playwright/test"

const conversation = "current-session-timeline-rows--conversation"
const thinkingSelector = '[data-timeline-row="Thinking"]'
const reasoningSelector = '[data-component="reasoning-part"]'
const bodyText = "I will inspect the timeline before changing its state."
const headingName = "Inspecting stability"

for (const mode of ["hidden", "compact", "full"] as const) {
  for (const reasoning of ["blank", "heading"] as const) {
    test(`projects ${mode} mode with ${reasoning} active reasoning`, async ({ mount }) => {
      const timeline = await mount(conversation, { args: { scenario: "reasoning", mode, reasoning } })
      await expect(timeline.locator('[data-timeline-row="UserMessage"]')).toContainText(
        "Find why the Session header shifts after the first streamed response.",
      )
      const active = mode !== "hidden"
      const live = timeline.locator(thinkingSelector)
      const part = timeline.locator(reasoningSelector)
      const heading = timeline.getByRole("heading", { name: headingName, exact: true })
      await expect(live).toHaveCount(active ? 1 : 0)
      await expect(part).toHaveCount(active ? 1 : 0)

      if (!active) {
        await expect(timeline.getByText(headingName, { exact: true })).toHaveCount(0)

        return
      }

      const trigger = live.getByRole("button", { name: "Thinking", exact: true })
      await expect(trigger).toBeVisible()
      await expect(trigger.locator('[data-component="text-shimmer"]')).toHaveAttribute("data-active", "true")
      if (reasoning === "blank") {
        await expect(part.locator('[data-slot="reasoning-part-run"]')).toHaveCount(0)

        return
      }

      const body = part.getByText(bodyText, { exact: true })
      await expect(trigger).toHaveAttribute("aria-expanded", String(mode === "full"))

      if (mode === "compact") {
        await expect(heading).toBeHidden()
        await expect(body).toBeHidden()
        await trigger.click()
      }

      await expect(trigger).toHaveAttribute("aria-expanded", "true")
      await expect(heading).toBeVisible()
      await expect(body).toBeVisible()
      await trigger.click()
      await expect(trigger).toHaveAttribute("aria-expanded", "false")
      await expect(heading).toBeHidden()
      await expect(body).toBeHidden()
    })
  }

  for (const following of ["tool", "text"] as const) {
    test(`settles reasoning before ${following} in ${mode} mode`, async ({ mount }) => {
      const timeline = await mount(conversation, {
        args: {
          scenario: "reasoning",
          mode,
          reasoning: "heading",
          tool: following === "tool",
          text: following === "text" ? "The timeline is stable" : "",
        },
      })
      const part = timeline.locator(reasoningSelector)
      const next = (scope: Locator) =>
        following === "tool"
          ? scope.locator('[data-timeline-part-id="tool_reasoning_projection_skill"]')
          : scope.getByText("The timeline is stable", { exact: true })
      await expect(next(timeline)).toBeVisible()
      await expect(timeline.locator(thinkingSelector)).toHaveCount(0)
      await expect(part).toHaveCount(mode === "hidden" ? 0 : 1)

      if (mode === "hidden") {
        await expect(timeline.getByText(headingName, { exact: true })).toHaveCount(0)

        return
      }

      const rows = timeline.locator('[data-timeline-row="AssistantPart"]')
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0).locator(reasoningSelector)).toBeVisible()
      await expect(next(rows.nth(1))).toBeVisible()

      const thought = part.getByRole("button", { name: /^Thought\b/ })
      const heading = part.getByRole("heading", { name: headingName, exact: true })
      // Expanded reasoning is a live default; settled thoughts close unless the reader chose otherwise.
      await expect(thought).toHaveAccessibleName("Thought 7s")
      await expect(thought).toHaveAttribute("aria-expanded", "false")
      await expect(heading).toBeHidden()
      await expect(thought.locator('[data-component="text-shimmer"]')).toHaveAttribute("data-active", "false")
      await thought.click()
      await expect(thought).toHaveAttribute("aria-expanded", "true")
      await expect(heading).toBeVisible()
      await expect(part.getByText(bodyText, { exact: true })).toBeVisible()
    })
  }
}

// Moved from packages/app/e2e/regression/session-timeline-reasoning-projection.spec.ts
test("does not infer reasoning visibility from provider identity", async ({ mount }) => {
  const timeline = await mount(conversation, {
    args: { scenario: "reasoning", reasoning: "none", text: "No reasoning payload" },
  })

  await expect(timeline.locator(thinkingSelector)).toHaveCount(0)
  await expect(timeline.locator(reasoningSelector)).toHaveCount(0)
  await expect(timeline.getByText("No reasoning payload", { exact: true })).toBeVisible()
})

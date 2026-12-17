import { expect, test } from "../../lab/playwright/test"

// Moved from packages/app/e2e/regression/session-timeline-notices.spec.ts
test("does not report a subagent launch while its input streams", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "delegation" } })
  await expect(
    timeline.getByText("Find why the Session header shifts after the first streamed response."),
  ).toBeVisible()
  await expect(timeline.locator('[data-slot="timeline-event-item"][data-kind="subagent"]')).toHaveCount(0)
  await expect(timeline.locator('[data-timeline-row="Thinking"]')).toHaveCount(0)
})

// Moved from packages/app/e2e/regression/session-timeline-notices.spec.ts
test("shows a started event for requested background work", async ({ mount }) => {
  const timeline = await mount("current-session-research-agents--agent-research", { args: { scenario: "background" } })
  const event = timeline.locator('[data-slot="timeline-event-item"][data-kind="subagent"]')
  await expect(event).toBeVisible()
  await expect(event).toContainText("Started")
  await expect(event).toContainText("Inspect code")
  await expect(event).not.toContainText("(background)")
})

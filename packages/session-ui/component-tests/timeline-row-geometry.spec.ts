import { expect, test } from "../../lab/playwright/test"

const consecutive = "current-session-research-agents--consecutive-subagents"

const research = "current-session-research-agents--agent-research"

test("a long shell command leaves the exit badge on one line", async ({ mount, page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const timeline = await mount("current-session-terminal-work--fixed-and-passed")
  const badge = timeline.getByText("Exit 1", { exact: true })
  await badge.click()
  await expect(timeline.getByText("bun test src/timeline/rows-current.test.ts", { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const lines = await badge.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getClientRects().length
  })
  expect(lines).toBe(1)
})

// Subagents keep their own event rows even where surrounding activity is grouped.
for (const placement of ["separate", "grouped"] as const) {
  test(`consecutive subagent labels keep the 20px block gap when ${placement}`, async ({ mount }) => {
    const timeline = await mount(consecutive, { args: { subagents: placement } })

    if (placement === "grouped") {
      await timeline.locator('[data-component="collapsed-tool-group"] [data-slot="collapsible-trigger"]').click()
    }

    const surfaces = timeline.locator('[data-component="timeline-subagent"] > [data-slot="timeline-event-item"]')

    await expect(surfaces).toHaveCount(4)

    const boxes = await surfaces.evaluateAll((elements) =>
      elements.map((element) => {
        const surface = element.querySelector('[data-slot="timeline-event-item-name"]')!.getBoundingClientRect()
        const trigger = element.getBoundingClientRect()

        return {
          height: surface.height,
          top: surface.top,
          bottom: surface.bottom,
          triggerTop: trigger.top,
          triggerBottom: trigger.bottom,
        }
      }),
    )

    for (const box of boxes) {
      expect(box.height).toBe(16)
      expect(box.top - box.triggerTop).toBe(6)
      expect(box.triggerBottom - box.bottom).toBe(6)
    }

    for (const [index, box] of boxes.slice(1).entries()) expect(box.top - boxes[index]!.bottom).toBe(20)
  })
}

// An error card's trigger keeps the 28px click area (16px line + 6px padding above and below) rather than collapsing to
// tool-error-card.css's 24px height with 12px of padding, which would squeeze its title into a 12px box.
test("tool error card triggers keep their 28px click area", async ({ mount }) => {
  const timeline = await mount(research, { args: { scenario: "failures" } })

  const triggers = timeline.locator(
    '[data-component="card"][data-kind="tool-error-card"] > [data-component="collapsible"] > [data-slot="collapsible-trigger"]',
  )

  await expect(triggers.first()).toBeVisible()
  expect(await triggers.count()).toBeGreaterThan(0)

  const heights = await triggers.evaluateAll((elements) =>
    elements.map((element) => {
      const trigger = element.getBoundingClientRect()
      const content = element.querySelector('[data-slot="basic-tool-tool-trigger-content"]')!.getBoundingClientRect()

      return {
        triggerHeight: trigger.height,
        contentTop: content.top,
        contentBottom: content.bottom,
        triggerTop: trigger.top,
        triggerBottom: trigger.bottom,
      }
    }),
  )

  for (const box of heights) {
    expect(box.triggerHeight).toBe(28)
    expect(box.contentTop).toBeGreaterThanOrEqual(box.triggerTop)
    expect(box.contentBottom).toBeLessThanOrEqual(box.triggerBottom)
  }
})

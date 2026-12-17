import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("./session-trimming.fixture.tsx", import.meta.url))

test("renders retained history as standalone Markdown and removes suppressed history", async ({ mount, page }) => {
  await mount("review-timeline-notice-runs--model-model")
  await page.evaluate(async (fixture) => {
    document.documentElement.dir = "rtl"
    const { mountSessionTrimming } = await import(fixture)
    mountSessionTrimming()
  }, fixture)

  const root = page.getByTestId("session-trimming-fixture")
  const timeline = root.locator('[data-component="session-timeline"]')
  await root.getByRole("button", { name: "Replace history", exact: true }).click()

  for (const id of ["skill", "system", "synthetic", "location", "model", "shell", "prompt"]) {
    const note = timeline
      .locator('[data-timeline-row="Notice"] [data-component="markdown"]')
      .filter({ hasText: `Retained ${id}` })
    await expect(note.locator("strong")).toHaveText(`Retained ${id}`)
    await expect(note).toHaveAttribute("dir", "auto")
    await expect(note.locator("code")).toHaveText("/repo/file.ts")
  }

  await expect(timeline).not.toContainText("Original")
  await expect(timeline.locator('[data-slot="session-timeline-notice"]')).toHaveCount(0)
  await expect(timeline.locator('[data-component="context-tool-group"]')).toHaveCount(0)
  await expect(timeline.getByRole("link")).toHaveCount(0)
  await expect(timeline).toContainText("Server-edited answer")

  await root.getByRole("button", { name: "Suppress history", exact: true }).click()
  await expect(timeline.locator("[data-timeline-row]")).toHaveCount(1)
  await expect(timeline.locator("[data-timeline-row]")).toHaveAttribute("data-timeline-row", "AssistantPart")
  await expect(timeline.locator('[data-component="markdown"]')).toHaveText("Server-edited answer")
  await expect(timeline).not.toContainText("Original")

  await root.getByRole("button", { name: "Replace history", exact: true }).click()
  await expect(timeline.locator('[data-timeline-row="Notice"]')).toHaveCount(7)
  await expect(timeline).not.toContainText("Original")
})

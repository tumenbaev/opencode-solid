import { expect, test } from "../../lab/playwright/test"

test("keeps grouped file choices when the activity group reopens", async ({ mount }) => {
  const root = await mount("current-session-file-changes--appending-tool-calls")
  const group = root.locator('[data-timeline-part-ids="tool_shell_existing,tool_patch_existing"]')
  const disclosure = group.getByRole("button", { name: "Edited a.ts, b.ts · 1 command", exact: true })
  await disclosure.click()

  const files = group.locator('[data-timeline-part-id="tool_patch_existing"] [data-slot="accordion-item"]')
  const first = files.filter({ hasText: "a.ts" })
  const second = files.filter({ hasText: "b.ts" })
  await expect(files).toHaveCount(2)
  await expect(files.getByRole("button", { expanded: false })).toHaveCount(2)
  await expect(files.locator('[data-component="file"]')).toHaveCount(0)

  await first.getByRole("button").click()
  await expect(first.getByRole("region")).toBeVisible()
  await expect(second.getByRole("button")).toHaveAttribute("aria-expanded", "false")

  await disclosure.click()
  await expect(disclosure).toHaveAttribute("aria-expanded", "false")
  await expect(files).toHaveCount(0)
  await disclosure.click()
  await expect(files).toHaveCount(2)
  await expect(first.getByRole("button")).toHaveAttribute("aria-expanded", "true")
  await expect(first.getByRole("region")).toBeVisible()
  await expect(second.getByRole("button")).toHaveAttribute("aria-expanded", "false")
  await expect(second.getByRole("region")).toHaveCount(0)
})

for (const tool of ["edit", "write"]) {
  test(`${tool} preserves input fallback and disclosure through completion`, async ({ mount }) => {
    const root = await mount("current-session-file-changes--file-tool-fallbacks", { args: { tool } })
    const file = root.getByRole("button", { name: /example\.ts/ })
    await expect(file).toHaveAttribute("aria-expanded", "false")
    await file.click()
    await expect(root.locator('[data-component="file"]')).toContainText(tool === "edit" ? "after" : "written")
    await root.getByRole("button", { name: "Complete file tool" }).click()
    await expect(root.getByText("Example diagnostic")).toBeVisible()
    await expect(file).toHaveAttribute("aria-expanded", "true")
    await file.click()
    await expect(file).toHaveAttribute("aria-expanded", "false")
    await expect(root.getByText("Example diagnostic")).toBeVisible()
  })
}

// Product regression from 010cd6131e: an empty write renders no file row. Remove `fail` once it is fixed.
test.fail("empty writes still show a file row", async ({ mount }) => {
  const root = await mount("current-session-file-changes--file-tool-fallbacks", {
    args: { tool: "write", empty: true },
  })

  await root.getByRole("button", { name: "Complete file tool" }).click()
  const file = root.getByRole("button", { name: /example\.ts/ })
  await expect(file).toHaveAttribute("aria-expanded", "false", { timeout: 1_000 })
  await file.click()
  await expect(file).toHaveAttribute("aria-expanded", "true")
  await expect(root.locator('[data-component="file"]')).toBeAttached()
  await expect(file).toBeVisible()
})

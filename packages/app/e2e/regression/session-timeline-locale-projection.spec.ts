import { expect, test } from "@playwright/test"
import { assistantMessage, setupTimeline, toolPart, userMessage } from "../utils/timeline"

for (const locale of ["de", "ar"] as const) {
  test(`projects a localized exploration summary in ${locale}`, async ({ page }) => {
    const ids = [`prt_locale_${locale}_01_read`, `prt_locale_${locale}_02_glob`]
    await setupTimeline(page, {
      messages: [
        userMessage(),
        assistantMessage([
          toolPart(ids[0]!, "read", "completed", { path: "src/a.ts" }),
          toolPart(ids[1]!, "glob", "completed", { path: ".", pattern: "**/*.ts" }),
        ]),
      ],
      locale,
    })

    const group = page.locator(`[data-timeline-part-ids="${ids.join(",")}"]`)
    const label = locale === "de" ? "Erkundet 1 Datei, 1 Suche" : "استكشف 1 ملف, 1 عملية بحث"
    await expect(group.getByRole("button")).toHaveAccessibleName(label)
    await expect(page.locator("html")).toHaveAttribute("lang", locale)
  })
}

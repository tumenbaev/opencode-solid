import { expect, test } from "@playwright/test"
import { timelinePresets } from "@opencode/session-ui/timeline/detail"
import { setupTimeline } from "../utils/timeline"

test("keeps a long system notice on one line in a narrow timeline", async ({ page }) => {
  const description = `Instructions changed\n${"bun run inspect --target src/renderer/session-timeline.ts --output artifacts/inspection-report.json ".repeat(5)}--updated`

  await setupTimeline(page, {
    settings: {
      timelineDetail: { ...timelinePresets[2].value, notices: { placement: "separate" } },
    },
    locale: "ar",
    viewport: { width: 390, height: 900 },
    sessionMessages: [
      { id: "msg_notice_user", type: "user", text: "Inspect the project.", time: { created: 1 } },
      { id: "msg_notice_system", type: "system", text: description, time: { created: 2 } },
    ],
  })

  const notice = page.locator('[data-slot="session-timeline-notice"]')
  await expect(notice).toHaveText([description])
  await expect
    .poll(() =>
      notice.evaluate((element) => {
        const style = getComputedStyle(element)
        return {
          singleLine:
            Math.abs(
              element.clientHeight -
                parseFloat(style.paddingTop) -
                parseFloat(style.paddingBottom) -
                parseFloat(style.lineHeight),
            ) <= 1,
          clipped: style.overflowX === "hidden" && element.scrollWidth > element.clientWidth,
        }
      }),
    )
    .toEqual({ singleLine: true, clipped: true })
})

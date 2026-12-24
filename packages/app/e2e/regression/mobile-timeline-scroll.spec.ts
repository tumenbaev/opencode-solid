import { devices, expect, test, type Page } from "@playwright/test"
import { timelinePresets } from "@opencode/session-ui/timeline/detail"
import { pageMessagesFrom } from "../utils/app"
import { openSession } from "../utils/workspace"
import {
  assistantMessage,
  historyMessages,
  partDelta,
  partUpdated,
  reasoningPart,
  renderedPartID,
  session,
  sessionID,
  setupTimeline,
  shell,
  textPart,
  toolPart,
  userMessage,
  waitForVisualSettle,
} from "../utils/timeline"
import { capturePromptMotion, markPrompt, promptMotionIssues, readPromptPositions } from "../utils/prompt-motion"

// The thumb's track is the part of the timeline above the composer region, which the timeline scrolls on under.
const thumbSelector = '[data-slot="session-timeline-visible"] [data-orientation="vertical"]'

// The timeline's own scroll region. A shell tool's output inside it is a scroll region of the same name.
const timelineScroller = (page: Page) =>
  page
    .locator('[data-slot="session-timeline-scroll"]')
    .getByRole("region", { name: "scrollable content", exact: true })
    .filter({ has: page.locator("[data-timeline-key]") })

// Compositor prediction can add 20–25px to discrete CDP moves even in a plain
// scrollport. Disable it so the visual assertion measures the supplied gesture.
test.use({ colorScheme: "light", launchOptions: { args: ["--disable-features=ResamplingScrollEvents"] } })

test.describe("iPhone history", () => {
  // Chromium drives native gestures through the virtualizer's iOS user-agent path.
  test.use({ isMobile: true, hasTouch: true, userAgent: devices["iPhone 13"].userAgent })

  test("keeps a pinned transcript still as Working switches to Thinking and back", async ({ page }) => {
    const read = toolPart("prt_read", "read", "completed", { filePath: "package.json" })
    const timeline = await setupTimeline(page, {
      viewport: { width: 390, height: 844 },
      seedHistory: true,
      messages: [userMessage(), assistantMessage([read], { completed: false })],
      settings: { timelineDetail: timelinePresets[2].value },
    })
    const summary = '[data-component="collapsed-tool-group"]'
    const positions = async (label: "Working" | "Thinking") => {
      const status = `[data-component="text-shimmer"][aria-label="${label}"]`
      await expect(page.locator(status)).toBeInViewport()
      await waitForVisualSettle(page, [summary, status])
      return {
        summary: (await page.locator(summary).boundingBox())!.y,
        status: (await page.locator(status).boundingBox())!.y,
      }
    }

    await expect(page.getByRole("button", { name: "Explored 1 file", exact: true })).toBeInViewport({ timeout: 30_000 })
    const before = await positions("Working")
    await timeline.send(partUpdated(reasoningPart("prt_thought", "")))
    expect(await positions("Thinking")).toEqual(before)

    // The next read joins the same collapsed group, so no new line should push the transcript up.
    await timeline.send(partUpdated(reasoningPart("prt_thought", "Check the entry point.")))
    await timeline.send(partUpdated(toolPart("prt_next_read", "read", "running", { filePath: "main.ts" })))
    expect(await positions("Working")).toEqual(before)
  })

  for (const release of ["lift", "blur"] as const) {
    test(`holds the reply through a history prepend (${release})`, async ({ page }) => {
      const messages = historyMessages(60)
      const older = Promise.withResolvers<void>()
      const requests: string[] = []
      await setupTimeline(page, {
        viewport: { width: 390, height: 844 },
        sessionMessages: messages,
        pageMessages: pageMessagesFrom({ [sessionID]: messages }),
        beforeMessagesResponse: ({ before }) => (before ? older.promise : Promise.resolve()),
        onMessages: ({ phase, before }) => {
          if (phase === "start" && before) requests.push(before)
        },
      })

      const scroller = timelineScroller(page)
      const idleThumb = page.locator(`${thumbSelector}[data-visible="false"]`)
      await expect(scroller.getByText(/^Historical response 59\./)).toBeInViewport({ timeout: 30_000 })
      await page.evaluate(() => document.fonts.ready)
      await expect(idleThumb).toHaveCount(1)
      const devtools = await page.context().newCDPSession(page)
      const lift = () =>
        devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: Date.now() / 1000 })

      // The newest 40 messages are turns 40–59, with two messages per turn.
      const anchor = scroller.getByText(/^Historical response 40\./)
      // A correction held during a swipe can leave the browser at zero before
      // the first reply is in view. Continue swiping without waiting for idle.
      for (let swipe = 0; swipe < 25; swipe++) {
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: 100, y: 180 }],
          timestamp: restingTimestamp(),
        })
        for (let step = 1; step <= 12; step++)
          await devtools.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x: 100, y: 180 + step * 50 }],
            timestamp: restingTimestamp(),
          })
        const reached = await anchor.evaluateAll((els) => els.some((el) => el.getBoundingClientRect().top >= 0))
        if (requests.length || reached) break
        await lift()
      }

      await expect.poll(() => requests).toEqual([messages[80]!.id])
      await expect(anchor).toBeInViewport()
      const top = () => anchor.evaluate((element) => element.getBoundingClientRect().top)
      const index = () =>
        anchor.evaluate((element) => Number(element.closest("[data-index]")!.getAttribute("data-index")))
      const before = await top()
      const previousIndex = await index()

      older.resolve()
      // The held virtualizer may defer its native height change until release.
      await expect.poll(index).toBeGreaterThan(previousIndex)
      // Scroll idle alone must not release the correction while the finger is down.
      await expect(idleThumb).toHaveCount(1)
      expect(await scroller.evaluate((el) => el.scrollTop)).toBeLessThan(200)
      await expect(anchor).toBeInViewport()
      expect(await top()).toBeCloseTo(before, 0)
      expect(requests).toHaveLength(1)

      // Losing focus can leave the gesture without a touchend or touchcancel.
      if (release === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")))
      else await lift()
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(200)
      await expect(idleThumb).toHaveCount(1)
      await expect(anchor).toBeInViewport()
      expect(await top()).toBeCloseTo(before, 0)
      expect(requests).toHaveLength(1)
    })
  }
})

for (const device of ["Pixel 7"]) {
  test.describe(device, () => {
    // Chromium drives native touch input on the Android path.
    test.use({
      isMobile: true,
      hasTouch: true,
      userAgent: devices[device].userAgent,
      viewport: { width: 390, height: 844 },
    })

    test("immersive reading follows content but allows scrolling the last line higher", async ({ page }) => {
      const viewport = { width: 390, height: 844 }
      const devtools = await page.context().newCDPSession(page)
      await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 34 } })
      const content = "Earlier paragraph.\n\n".repeat(60)
      const id = "prt_immersive"
      const timeline = await setupTimeline(page, {
        viewport,
        messages: [userMessage(), assistantMessage([textPart(id, `${content}Last line.`)], { completed: false })],
      })
      const scroller = timelineScroller(page)
      await expect(page.getByText("Last line.", { exact: true })).toBeInViewport()
      await expect.poll(() => scroller.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(viewport.height)
      const gap = () =>
        scroller.evaluate((el) => {
          const tail = el.querySelector('[data-timeline-row="bottom-spacer"]')!
          return (el.getBoundingClientRect().bottom - tail.getBoundingClientRect().top) / el.clientHeight
        })
      await expect.poll(gap).toBeLessThan(0.2)
      await timeline.send(partUpdated(textPart(id, `${content}${content}Streamed line.`)))
      await expect(page.getByText("Streamed line.", { exact: true })).toBeInViewport()
      await expect.poll(gap).toBeLessThan(0.2)

      // Swiping from the compose zone scrolls the transcript instead of summoning the keyboard.
      const x = 300
      const y = viewport.height - 64
      await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] })
      await devtools.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 220 }] })
      await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      await expect.poll(gap).toBeCloseTo(0.3, 2)
      await expect(page.locator('[data-component="composer-editor"]')).toBeHidden()
    })

    test("keeps the reading position when returning from Changes", async ({ page }) => {
      const content = Array.from({ length: 60 }, (_, index) => `Reading line ${index}.`).join("\n\n")
      await setupTimeline(page, {
        messages: [userMessage(), assistantMessage([textPart("prt_reading", content)])],
        viewport: { width: 390, height: 844 },
      })
      const { anchor } = await readFrom(page, "Reading line 32.")
      const top = () => anchor.evaluate((element) => element.getBoundingClientRect().top)
      const before = await top()
      const tabs = page.getByRole("tablist", { name: "Session view" })
      await tabs.getByRole("tab", { name: "Changes" }).tap()
      await expect(anchor).toBeHidden()
      await tabs.getByRole("tab", { name: "Session" }).tap()
      await expect(anchor).toBeInViewport()
      await expect.poll(top).toBeCloseTo(before, 0)
    })

    test("the drawer restores a paragraph even when a reload puts it on an older page", async ({ page }) => {
      const content = Array.from({ length: 60 }, (_, index) => `Saved line ${index}.`).join("\n\n")
      const earlier = [
        userMessage([textPart("prt_question", "Long question")], { id: "msg_01", created: 1 }),
        assistantMessage([textPart("prt_answer", content)], { id: "msg_02", created: 2 }),
      ]
      const latest = userMessage([textPart("prt_latest", "New question")], { id: "msg_03", created: 3 })
      let updated = false
      await openSession(page, {
        name: "DrawerReading",
        sessions: [
          { id: "ses_read", title: "Long conversation" },
          { id: "ses_other", title: "Other conversation" },
        ],
        pageMessages: (id, _limit, before) => {
          if (id === "ses_other") return { items: [userMessage([textPart("prt_other", "Another question")])] }
          if (updated && !before) return { items: [latest], cursor: latest.id }
          return { items: earlier }
        },
      })
      const { anchor } = await readFrom(page, "Saved line 32.")
      const top = () => anchor.evaluate((line) => line.getBoundingClientRect().top)
      const before = await top()
      const select = async (title: string) => {
        await page.locator('[data-slot="mobile-tabs-trigger"]').tap()
        const drawer = page.getByRole("dialog", { name: "Sessions", exact: true })
        await drawer.getByText(title, { exact: true }).tap()
        await expect(drawer).toBeHidden()
      }
      await select("Other conversation")
      await expect(timelineScroller(page).getByText("Another question")).toBeInViewport()
      updated = true
      await page.reload()
      await select("Long conversation")
      await expect(anchor).toBeInViewport()
      await expect.poll(top).toBeCloseTo(before, 0)
    })

    test("reversing a touch drag stops following streamed output", async ({ page }, testInfo) => {
      const partID = "prt_mobile_stream"
      const content = Array.from({ length: 60 }, (_, index) => `Reading earlier output ${index}.\n\n`).join("")

      const timeline = await setupTimeline(page, {
        messages: [userMessage(), assistantMessage([textPart(partID, content)], { completed: false })],
        viewport: { width: 390, height: 844 },
      })

      const scroller = timelineScroller(page)

      const part = page.locator(`[data-timeline-part-id="${renderedPartID(partID)}"]`)
      const anchor = part.getByText("Reading earlier output 59.", { exact: true })
      await page.evaluate(() => document.fonts.ready)
      await expect(scroller.locator("[data-timeline-virtual-content]")).toBeVisible()
      await expect(anchor).toBeInViewport()
      const top = () => anchor.evaluate((line) => line.getBoundingClientRect().top)
      const bounds = (await scroller.boundingBox())!
      const devtools = await page.context().newCDPSession(page)
      const x = bounds.x + bounds.width / 3
      const y = bounds.y + bounds.height * 0.75
      const touch = (type: "touchStart" | "touchMove", offset: number) =>
        devtools.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: [{ x, y: y + offset }],
          timestamp: restingTimestamp(),
        })
      await touch("touchStart", 0)
      for (let offset = -10; offset >= -120; offset -= 10) await touch("touchMove", offset)
      const turn = await top()
      for (let offset = -110; offset <= -40; offset += 10) await touch("touchMove", offset)

      // CDP can acknowledge the last move before the compositor applies it. Keep the finger down until idle.
      await expect.poll(top).toBeGreaterThan(turn)
      await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)
      const before = await top()
      await timeline.send(
        partUpdated(textPart(partID, `${content}New streamed output.\n\n${"More output.\n\n".repeat(10)}`)),
      )
      await expect(part).toContainText("New streamed output.")
      await expect(part.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
      await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: Date.now() / 1000 })
      await testInfo.attach("held-touch.png", { body: await page.screenshot(), contentType: "image/png" })
      expect(await top()).toBeCloseTo(before, 0)
    })

    test("keeps the reading anchor when 2 earlier images load during a drag", async ({ page }, testInfo) => {
      const image = Promise.withResolvers<void>()
      const url = new URL("/mobile-scroll-images.svg", testInfo.project.use.baseURL).href
      await page.route(url, async (route) => {
        await image.promise
        await route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="340" height="600"><rect width="340" height="600" fill="steelblue"/></svg>',
        })
      })
      await setupTimeline(page, {
        messages: [
          userMessage(),
          assistantMessage(
            Array.from({ length: 6 }, (_, index) =>
              textPart(
                `prt_images_${index}`,
                index < 2
                  ? `Image ${index}.\n\n![Image ${index}](${url})`
                  : Array.from({ length: 12 }, (_, line) => `Part ${index} line ${line}.`).join("\n\n"),
              ),
            ),
            { completed: false },
          ),
        ],
        viewport: { width: 390, height: 844 },
      })
      const reading = await readFrom(page, "Part 2 line 0.")
      const images = [0, 1].map((index) => page.getByAltText(`Image ${index}`, { exact: true }))
      const rows = images.map((image) => reading.scroller.locator("[data-timeline-key]", { has: image }))

      const heights = await Promise.all(
        rows.map((row) => row.evaluate((element) => element.getBoundingClientRect().height)),
      )

      const before = await reading.anchor.evaluate((element) => element.getBoundingClientRect().top)
      const bounds = (await reading.scroller.boundingBox())!
      const devtools = await page.context().newCDPSession(page)
      await devtools.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: bounds.x + 120, y: bounds.y + 5 }],
        timestamp: restingTimestamp(),
      })
      image.resolve()

      for (const [index, row] of rows.entries()) {
        await expect(images[index]).toHaveJSProperty("naturalHeight", 600)
        await expect
          .poll(() => row.evaluate((element) => element.getBoundingClientRect().height))
          .toBe(heights[index] + 600)
      }

      await testInfo.attach("images-held.png", { body: await page.screenshot(), contentType: "image/png" })
      expect(await reading.anchor.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(before, 0)

      for (let step = 1; step <= 21; step++) {
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: bounds.x + 120, y: bounds.y + 5 + step * 30 }],
          timestamp: restingTimestamp(),
        })
        await expect
          .poll(() => reading.anchor.evaluate((element) => element.getBoundingClientRect().top))
          .toBeCloseTo(before + step * 30 - 15, 0)
      }

      await devtools.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
        timestamp: Date.now() / 1000,
      })
      await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)
      expect(await reading.anchor.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(
        before + 615,
        0,
      )
    })

    test("reaches the start without a gap or release jump after earlier output shrinks", async ({ page }, testInfo) => {
      const timeline = await setupTimeline(page, {
        messages: [
          userMessage(),
          assistantMessage(
            Array.from({ length: 6 }, (_, index) =>
              index < 2
                ? shell(
                    `prt_shrink_${index}`,
                    "running",
                    Array.from({ length: 4 }, (_, line) => `Output ${line}.`).join("\n\n"),
                  )
                : textPart(
                    `prt_shrink_text_${index}`,
                    Array.from({ length: 12 }, (_, line) => `Part ${index} line ${line}.`).join("\n\n"),
                  ),
            ),
            { completed: false },
          ),
        ],
        settings: { shellToolPartsExpanded: true },
        viewport: { width: 390, height: 844 },
      })

      const reading = await readFrom(page, "Part 2 line 0.")
      const bounds = (await reading.scroller.boundingBox())!
      const devtools = await page.context().newCDPSession(page)
      const part = page.locator(`[data-timeline-part-id="${renderedPartID("prt_shrink_0")}"]`)
      const row = reading.scroller.locator("[data-timeline-key]", { has: part })
      const height = await row.evaluate((element) => element.getBoundingClientRect().height)
      await devtools.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: bounds.x + 120, y: bounds.y + 5 }],
      })
      await timeline.send(partUpdated(shell("prt_shrink_0", "running", "Updated shorter output.")))
      await expect(part).toContainText("Updated shorter output.")
      await expect.poll(() => row.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(height)
      const capture = await capturePromptMotion(page, bounds)

      for (let step = 1; step <= 21; step++)
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: bounds.x + 120, y: bounds.y + 5 + step * 30 }],
        })
      const first = reading.scroller.locator('[data-timeline-row="UserMessage"]')
      await expect(first).toBeInViewport()
      await testInfo.attach("start-held.png", { body: await page.screenshot(), contentType: "image/png" })
      expect(await first.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(reading.start, 0)
      const before = await reading.anchor.evaluate((element) => element.getBoundingClientRect().top)
      await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)
      await testInfo.attach("start-released.png", { body: await page.screenshot(), contentType: "image/png" })
      expect(await first.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(reading.start, 0)
      expect(await reading.anchor.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(before, 0)
      const painted = await capture()
      await testInfo.attach("painted-prompt-motion", {
        body: JSON.stringify(painted.positions),
        contentType: "application/json",
      })
      expect(painted.positions.length).toBeGreaterThan(1)
      const issues = promptMotionIssues(painted.positions)

      if (issues.length) {
        for (const index of [Math.max(0, issues[0].frame - 1), issues[0].frame])
          await testInfo.attach(`painted-motion-${index}`, {
            body: Buffer.from(painted.frames[index], "base64"),
            contentType: "image/jpeg",
          })
      }

      expect(issues, "The painted prompt must not reverse or disappear during a one-direction drag").toEqual([])
    })

    for (const nestedStart of [500, 0]) {
      test(`nested output owns the gesture or chains at its boundary (${nestedStart})`, async ({ page }, testInfo) => {
        const timeline = await setupTimeline(page, {
          messages: [
            userMessage(),
            assistantMessage(
              [
                shell(
                  "prt_nested",
                  "completed",
                  Array.from({ length: 120 }, (_, index) => `Output line ${index}`).join("\n"),
                ),
                textPart("prt_nested_tail", "Latest output."),
              ],
              { completed: false },
            ),
          ],
          settings: { shellToolPartsExpanded: true },
          seedHistory: true,
          viewport: { width: 390, height: 844 },
        })

        const root = page.locator('[data-slot="session-timeline-scroll"]')
        const nested = page.locator(`[data-timeline-part-id="${renderedPartID("prt_nested")}"] [data-scrollable]`)
        const tail = page.getByText("Latest output.", { exact: true })
        await expect(root.locator("[data-timeline-virtual-content]")).toBeVisible()
        await expect(tail).toBeInViewport()

        if (nestedStart) {
          await page.evaluate(() => document.fonts.ready)
          const position = await tail.evaluate((element) => element.getBoundingClientRect().top)
          await nested.evaluate((element) => {
            element.scrollTop = 500
            // Control+End animates, and Chromium drops a key scroll that starts after that animation reaches
            // the end but before it finishes. Wait for the scroll to end there, not only for its offset.
            element.addEventListener("scrollend", function settled() {
              if (element.scrollHeight - element.clientHeight - element.scrollTop >= 1) return
              element.dataset.endSettled = ""
              element.removeEventListener("scrollend", settled)
            })
          })
          await nested.press("Control+End")
          await expect(nested).toHaveAttribute("data-end-settled")
          await nested.press("Control+Home")
          await expect(nested).toHaveJSProperty("scrollTop", 0)
          expect(await tail.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(position, 0)
        }

        await nested.evaluate((element, top) => (element.scrollTop = top), nestedStart)
        await expect(nested).toHaveJSProperty("scrollTop", nestedStart)
        const before = await tail.evaluate((element) => element.getBoundingClientRect().top)
        const bounds = (await nested.boundingBox())!
        const x = bounds.x + 100
        const y = bounds.y + bounds.height * (nestedStart ? 0.75 : 0.25)
        const devtools = await page.context().newCDPSession(page)
        await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] })

        if (nestedStart) {
          for (let step = 1; step <= 12; step++)
            await devtools.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [{ x, y: y - step * 10 }],
            })
          await expect.poll(() => nested.evaluate((element) => element.scrollTop)).toBeGreaterThan(550)
          const far = await nested.evaluate((element) => element.scrollTop)

          for (let step = 1; step <= 6; step++)
            await devtools.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [{ x, y: y - 120 + step * 10 }],
            })
          await expect.poll(() => nested.evaluate((element) => element.scrollTop)).toBeLessThan(far)
          expect(await tail.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(before, 0)
        }

        if (!nestedStart) {
          for (let step = 1; step <= 12; step++)
            await devtools.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [{ x, y: y + step * 10 }],
            })
          await expect
            .poll(() => tail.evaluate((element) => element.getBoundingClientRect().top))
            .toBeGreaterThan(before + 50)
        }

        await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
        await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)
        const released = await tail.evaluate((element) => element.getBoundingClientRect().top)
        await timeline.send(
          partUpdated(
            textPart(
              "prt_nested_tail",
              `Latest output.\n\nNew stream.\n\n${"Additional line.\n\n".repeat(30)}Latest stream end.`,
            ),
          ),
        )

        const latest = page
          .locator(`[data-timeline-part-id="${renderedPartID("prt_nested_tail")}"]`)
          .getByText("New stream.", { exact: true })

        await expect(latest).toBeAttached()
        await expect(root.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
        await testInfo.attach("nested-after-stream.png", { body: await page.screenshot(), contentType: "image/png" })

        if (nestedStart) {
          await expect(page.getByText("Latest stream end.", { exact: true })).toBeInViewport()
        }

        if (!nestedStart)
          expect(await tail.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(released, 0)
      })
    }

    for (const [width, release] of [
      [390, "touchEnd"],
      [1000, "touchCancel"],
    ] as const) {
      test(`detached session gestures do not unpin the selected session (${width}px, ${release})`, async ({
        page,
      }, testInfo) => {
        const second = "ses_gesture_destination"
        const content = Array.from({ length: 60 }, (_, index) => `Read output ${index}.`).join("\n\n")

        const fixture = await setupTimeline(page, {
          tabs: [sessionID, second],
          sessions: [session(), session({ id: second, title: "Second gesture session" })],
          messages: [userMessage(), assistantMessage([textPart("prt_session_gesture", content)], { completed: false })],
          viewport: { width, height: 900 },
        })

        const timeline = page.locator('[data-slot="session-timeline-scroll"]')
        const scroller = timelineScroller(page)
        const tail = page.getByText("Read output 59.", { exact: true })
        await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
        await expect(tail).toBeInViewport()
        await expect(timeline.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
        await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)
        const before = await tail.evaluate((element) => element.getBoundingClientRect().top)
        const bounds = (await scroller.boundingBox())!
        const point = { x: bounds.x + 150, y: bounds.y + 200 }
        const oldTarget = await page.evaluateHandle((point) => document.elementFromPoint(point.x, point.y), point)
        const oldRoot = (await scroller.elementHandle())!
        const devtools = await page.context().newCDPSession(page)
        await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: point.x, y: point.y + 40 }],
        })
        await expect.poll(() => tail.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThan(before)

        if (width < 768) {
          await page.locator('[data-slot="mobile-tabs-trigger"]').click()
          await page
            .locator('[data-slot="mobile-tabs-drawer"]')
            .locator(`[data-titlebar-tab-link][href$="/session/${second}"]`)
            .click()
          await expect(page.locator('[data-slot="mobile-tabs-trigger"]')).toContainText("Second gesture session")
        }

        if (width >= 768) {
          await page.locator(`[data-titlebar-tab-link][href$="/session/${second}"]`).click()
          await expect(page.getByRole("heading", { name: "Second gesture session", exact: true })).toBeVisible()
        }

        await expect(page).toHaveURL(new RegExp(`/session/${second}$`))
        await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
        await expect(tail).toBeInViewport()
        await expect.poll(() => oldTarget.evaluate((element) => element?.isConnected)).toBe(false)
        expect(await oldRoot.evaluate((element) => element.isConnected)).toBe(false)
        const selected = await tail.evaluate((element) => element.getBoundingClientRect().top)
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: point.x, y: point.y + 70 }],
        })
        await devtools.send("Input.dispatchTouchEvent", { type: release, touchPoints: [] })
        expect(await tail.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(selected, 0)
        await oldTarget.dispose()
        await oldRoot.dispose()

        const delta = partDelta(
          "prt_session_gesture",
          `\n\n${Array.from({ length: 30 }, (_, index) => `Newly streamed ${index}.`).join("\n\n")}`,
        )

        if (delta.type !== "session.text.delta") throw new Error("Expected a text delta")
        await fixture.send({ ...delta, data: { ...delta.data, sessionID: second } })
        await expect(page.getByText("Newly streamed 29.", { exact: true })).toBeInViewport()
        await testInfo.attach("selected-session-follows.png", {
          body: await page.screenshot(),
          contentType: "image/png",
        })
      })
    }

    // Released Home, Control+Home, Control+End, and scrollbar take the same prepareNavigation path as these rows.
    for (const handoff of [
      { key: "Home", held: true },
      { key: "End", held: false },
      { key: "Control+Home", held: true },
      { key: "latest", held: false },
      { key: "scrollbar", held: true },
      { key: "scrollbar-large", held: true },
    ] as const) {
      test(`${handoff.key} takes over after a touch adjustment (${handoff.held ? "held" : "released"})`, async ({
        page,
      }, testInfo) => {
        const growsDuringDrag = handoff.key === "scrollbar" && handoff.held
        const growsBeforeDrag = handoff.key === "scrollbar-large"
        const usesScrollbar = handoff.key.startsWith("scrollbar")
        const image = Promise.withResolvers<void>()
        const imageURL = new URL("/scrollbar-drag-image.svg", testInfo.project.use.baseURL).href

        if (growsDuringDrag || growsBeforeDrag)
          await page.route(imageURL, async (route) => {
            await image.promise
            await route.fulfill({
              contentType: "image/svg+xml",
              body: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="${growsBeforeDrag ? 4000 : 300}"><rect width="300" height="${growsBeforeDrag ? 4000 : 300}" fill="steelblue"/></svg>`,
            })
          })

        const fixture = await setupTimeline(page, {
          messages: [
            userMessage(),
            assistantMessage(
              [
                textPart(
                  "prt_handoff_prefix",
                  Array.from({ length: 40 }, (_, index) => `Prefix ${index}.`).join("\n\n") +
                    (growsDuringDrag || growsBeforeDrag ? `\n\n![Earlier diagram](${imageURL})` : ""),
                ),
                shell("prt_handoff_shell", "running", "A short."),
                textPart(
                  "prt_handoff_reading",
                  Array.from({ length: 60 }, (_, index) => `Reading ${index}.`).join("\n\n"),
                ),
              ],
              { completed: false },
            ),
          ],
          settings: { shellToolPartsExpanded: true },
          viewport: { width: 390, height: 844 },
        })

        const timeline = page.locator('[data-slot="session-timeline-scroll"]')
        const scroller = timelineScroller(page)
        await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
        await expect(page.getByText("Reading 59.", { exact: true })).toBeInViewport()
        await page.evaluate(() => document.fonts.ready)
        await scroller.evaluate((element) => {
          element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }))
          element.scrollTop = 0
        })
        const first = scroller.locator('[data-timeline-row="UserMessage"]')
        await expect(first).toBeInViewport()
        const start = await first.evaluate((element) => element.getBoundingClientRect().top)
        await expect(page.getByText("Prefix 39.", { exact: true })).toBeAttached()
        await expect(timeline.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
        await scroller.evaluate(
          (element, distance) => (element.scrollTop = element.scrollHeight - element.clientHeight - distance),
          // The shell must already be above the first visible row when it grows, even with no composer.
          growsBeforeDrag ? 1050 : handoff.key === "latest" ? 800 : 80,
        )
        await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)
        const latest = page.getByRole("button", { name: "Jump to latest", exact: true })

        if (handoff.key === "latest") await expect(latest.locator("..")).toHaveCSS("opacity", "1")

        const row = scroller.locator("[data-timeline-key]", {
          has: page.locator(`[data-timeline-part-id="${renderedPartID("prt_handoff_shell")}"]`),
        })

        const height = await row.evaluate((element) => element.getBoundingClientRect().height)
        const anchor = page.getByText("Reading 50.", { exact: true })
        const position = () => anchor.evaluate((element) => element.getBoundingClientRect().top)
        const initial = await position()
        const bounds = (await scroller.boundingBox())!
        const devtools = await page.context().newCDPSession(page)

        if (handoff.key.startsWith("Control+"))
          await scroller.evaluate((element) => {
            document.addEventListener("keydown", function observe(event) {
              if (!event.ctrlKey || !["Home", "End"].includes(event.key)) return
              element.dataset.nativeScrollPrevented = String(event.defaultPrevented)
              document.removeEventListener("keydown", observe)
            })
          })
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: bounds.x + 100, y: bounds.y + 200 }],
        })
        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: bounds.x + 100, y: bounds.y + 230 }],
        })
        await expect.poll(position).toBeGreaterThan(initial)
        const reading = await position()
        await fixture.send(
          partUpdated(
            shell(
              "prt_handoff_shell",
              "running",
              Array.from({ length: 10 }, (_, index) => `Shell A line ${index}.`).join("\n\n"),
            ),
          ),
        )
        await expect
          .poll(() => row.evaluate((element) => element.getBoundingClientRect().height))
          .toBeGreaterThan(height)
        // Android can correct scrollTop immediately; iOS must hold it. What
        // matters to the reader is that the row under the finger stays put.
        expect(await position()).toBeCloseTo(reading, 0)

        if (growsBeforeDrag) {
          image.resolve()
          const diagram = page.getByAltText("Earlier diagram", { exact: true })
          await expect(diagram).toHaveJSProperty("naturalHeight", 4000)
          await expect
            .poll(() =>
              scroller
                .locator("[data-timeline-key]", { has: diagram })
                .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBeGreaterThan(4000)
          expect(await position()).toBeCloseTo(reading, 0)
        }

        const thumb = usesScrollbar ? page.locator(thumbSelector) : undefined
        await thumb?.hover()
        const grip = await thumb?.boundingBox()

        await devtools.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: bounds.x + 100, y: bounds.y + 260 }],
        })

        await expect.poll(position).toBeCloseTo(reading + 30, 0)

        if (!handoff.held) await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })

        if (handoff.key === "latest") {
          await latest.click()
          // The hidden button no longer covers the timeline, so a resting pointer would hover it and keep the thumb shown.
          await page.mouse.move(0, 0)
        }

        if (handoff.key !== "latest" && !usesScrollbar) await scroller.press(handoff.key)

        if (handoff.key.startsWith("Control+"))
          await expect(scroller).toHaveAttribute("data-native-scroll-prevented", "false")

        if (usesScrollbar) {
          expect(grip).toBeTruthy()

          if (!grip) return
          const before = await position()
          await page.mouse.down()
          expect(await anchor.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(before, 0)
          await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 4)
          await expect
            .poll(() => anchor.evaluate((element) => element.getBoundingClientRect().top))
            .toBeGreaterThan(before)
          expect((await anchor.evaluate((element) => element.getBoundingClientRect().top)) - before).toBeLessThan(60)

          if (growsDuringDrag) {
            const prefix = scroller.locator("[data-timeline-key]", {
              has: page.locator(`[data-timeline-part-id="${renderedPartID("prt_handoff_prefix")}"]`),
            })

            const prefixHeight = await prefix.evaluate((element) => element.getBoundingClientRect().height)
            const held = await position()
            // More content can arrive after the thumb has already captured the pointer.
            image.resolve()
            await expect(page.getByAltText("Earlier diagram", { exact: true })).toHaveJSProperty("naturalHeight", 300)
            await expect
              .poll(() => prefix.evaluate((element) => element.getBoundingClientRect().height))
              .toBeGreaterThan(prefixHeight)
            expect(await position()).toBeCloseTo(held, 0)
          }

          await page.mouse.move(grip.x + grip.width / 2, bounds.y + 5)
          await page.mouse.up()
          await page.mouse.move(0, 0)
        }

        const toStart = handoff.key.endsWith("Home") || usesScrollbar

        if (toStart) await expect(first).toBeInViewport()

        if (!toStart) await expect(page.getByText("Reading 59.", { exact: true })).toBeInViewport()
        await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)

        if (handoff.held) await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })

        if (toStart)
          expect(await first.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(start, 0)
        await testInfo.attach("touch-navigation-handoff.png", {
          body: await page.screenshot(),
          contentType: "image/png",
        })
      })
    }

    for (const [detach, release] of [
      ["scroll", "touchEnd"],
      ["stream", "touchCancel"],
    ] as const) {
      {
        const cause =
          detach === "scroll" ? "scrolling the touch target out of view" : "streaming replaces the touch target"

        test(`returns Home after ${cause} (${release})`, async ({ page }, testInfo) => {
          const image = Promise.withResolvers<void>()
          const url = new URL(`/${detach}-target-image.svg`, testInfo.project.use.baseURL).href
          await page.route(url, async (route) => {
            await image.promise
            await route.fulfill({
              contentType: "image/svg+xml",
              body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="steelblue"/></svg>',
            })
          })

          const fixture = await setupTimeline(page, {
            messages: [
              userMessage(),
              assistantMessage(
                detach === "scroll"
                  ? Array.from({ length: 80 }, (_, index) =>
                      textPart(
                        `prt_lifecycle_${index}`,
                        `Part ${index}.${index === 36 ? `\n\n![Delayed image](${url})` : ""}`,
                      ),
                    )
                  : [
                      textPart(
                        "prt_target_prefix",
                        Array.from({ length: 60 }, (_, index) => `Prefix ${index}.`).join("\n\n"),
                      ),
                      textPart("prt_target_image", `Earlier image.\n\n![Delayed image](${url})`),
                      textPart(
                        "prt_target_reading",
                        Array.from({ length: 25 }, (_, index) => `Reading ${index}.`).join("\n\n"),
                      ),
                      textPart("prt_target_heading", "Heading text"),
                    ],
                { completed: false },
              ),
            ],
            viewport: { width: 390, height: 844 },
          })

          const timeline = page.locator('[data-slot="session-timeline-scroll"]')
          const scroller = timelineScroller(page)
          const hidden = page.locator(`${thumbSelector}[data-visible="false"]`)
          const heading = page.locator(`[data-timeline-part-id="${renderedPartID("prt_target_heading")}"]`)
          const last = detach === "scroll" ? page.getByText("Part 79.", { exact: true }) : heading
          await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
          await expect(last).toBeInViewport()
          await page.evaluate(() => document.fonts.ready)
          await expect(timeline.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
          await scroller.evaluate((element) => {
            element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }))
            element.scrollTop = 0
          })
          const first = scroller.locator('[data-timeline-row="UserMessage"]')
          await expect(first).toBeInViewport()
          const start = await first.evaluate((element) => element.getBoundingClientRect().top)

          // Measure the history before exercising a gesture across the virtual window.
          if (detach === "scroll")
            for (let index = 0; index < 10; index++) {
              await scroller.evaluate((element) => (element.scrollTop += 300))
            }

          if (detach === "stream") await expect(hidden).toHaveCount(1)
          await scroller.evaluate((element) => (element.scrollTop = element.scrollHeight))
          await expect(last).toBeInViewport()
          await expect(hidden).toHaveCount(1)
          const devtools = await page.context().newCDPSession(page)

          if (detach === "scroll") {
            const bounds = (await scroller.boundingBox())!
            // Start far enough down that the drag takes the touched row beyond the mounted overscan
            // even with the reader's additional scroll range below the last part.
            const touched = page.getByText("Part 73.", { exact: true })
            await expect(touched).toBeInViewport()
            const box = (await touched.boundingBox())!
            const point = { x: bounds.x + 100, y: box.y + box.height / 2 }
            await devtools.send("Input.dispatchTouchEvent", {
              type: "touchStart",
              touchPoints: [point],
              timestamp: restingTimestamp(),
            })

            // Drag beyond the ten trailing rows while keeping the delayed image in the leading buffer.
            for (let step = 1; step <= 32; step++)
              await devtools.send("Input.dispatchTouchEvent", {
                type: "touchMove",
                touchPoints: [{ x: point.x, y: point.y + step * 30 }],
                timestamp: restingTimestamp(),
              })
            await expect(touched).not.toBeInViewport()
            await devtools.send("Input.dispatchTouchEvent", {
              type: release,
              touchPoints: [],
              timestamp: Date.now() / 1000,
            })
            await expect(hidden).toHaveCount(1)
            await expect(touched).toHaveCount(0)
          }

          if (detach === "stream") {
            const bounds = (await heading.getByText("Heading text", { exact: true }).boundingBox())!
            const point = { x: bounds.x + 25, y: bounds.y + bounds.height / 2 }
            const target = await page.evaluateHandle((point) => document.elementFromPoint(point.x, point.y), point)
            await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
            await devtools.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [{ x: point.x, y: point.y + 60 }],
            })
            await expect(page.locator(`${thumbSelector}[data-visible="true"]`)).toHaveCount(1)
            await fixture.send(partDelta("prt_target_heading", "\n\nMore content."))
            await expect(heading).toContainText("More content.")
            await expect(heading.locator("p")).toHaveCount(2)
            await expect.poll(() => target.evaluate((element) => element?.isConnected)).toBe(false)
            await devtools.send("Input.dispatchTouchEvent", { type: release, touchPoints: [] })
            await target.dispose()
            await expect(hidden).toHaveCount(1)
          }

          const anchor = page.getByText(detach === "scroll" ? "Part 50." : "Reading 20.", { exact: true })
          await expect(anchor).toBeInViewport()
          const before = await anchor.evaluate((element) => element.getBoundingClientRect().top)
          if (detach === "scroll") {
            const earlier = page.getByText("Part 36.", { exact: true })
            await expect(earlier).toBeAttached()
            await expect(earlier).not.toBeInViewport()
          }
          image.resolve()
          const loaded = page.getByAltText("Delayed image", { exact: true })
          await expect(loaded).toHaveJSProperty("naturalHeight", 300)
          await expect
            .poll(() =>
              scroller
                .locator("[data-timeline-key]", { has: loaded })
                .evaluate((element) => element.getBoundingClientRect().height),
            )
            .toBeGreaterThan(300)
          expect(await anchor.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(before, 0)
          await scroller.press("Home")
          await expect(first).toBeInViewport()
          await expect(hidden).toHaveCount(1)
          expect(await first.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(start, 0)
          await testInfo.attach("home-after-touch.png", { body: await page.screenshot(), contentType: "image/png" })
        })
      }
    }

    test("keeps the visible row anchored through reflow and touch cancellation", async ({ page }, testInfo) => {
      await setupTimeline(page, {
        messages: [
          userMessage(),
          assistantMessage(
            Array.from({ length: 40 }, (_, index) =>
              textPart(`prt_reflow_${index}`, `Section ${index}. ${"Adjacent part content. ".repeat(16)}`),
            ),
          ),
        ],
        viewport: { width: 700, height: 844 },
      })
      const timeline = page.locator('[data-slot="session-timeline-scroll"]')
      const scroller = timelineScroller(page)
      await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
      const tail = page.getByText("Section 39.", { exact: false })
      await expect(tail).toBeInViewport()
      await page.evaluate(() => document.fonts.ready)
      await expect(timeline.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
      const bounds = (await scroller.boundingBox())!
      const before = await tail.evaluate((element) => element.getBoundingClientRect().top)
      const devtools = await page.context().newCDPSession(page)
      await devtools.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: bounds.x + 130, y: bounds.y + 100 }],
      })
      await devtools.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: bounds.x + 130, y: bounds.y + 200 }],
      })
      await expect
        .poll(() => tail.evaluate((element) => element.getBoundingClientRect().top))
        .toBeGreaterThan(before + 50)
      await expect(page.locator(`${thumbSelector}[data-visible="false"]`)).toHaveCount(1)

      const chosen = await scroller.evaluate((root) => {
        const view = root.getBoundingClientRect()
        const rows = [...root.querySelectorAll<HTMLElement>("[data-timeline-key]")]
        const above = rows.filter((row) => row.getBoundingClientRect().bottom <= view.top).slice(-2)
        const first = rows.find((row) => row.getBoundingClientRect().bottom > view.top)!

        return {
          above: above.map((row) => ({ key: row.dataset.timelineKey, height: row.getBoundingClientRect().height })),
          key: first.dataset.timelineKey,
          top: first.getBoundingClientRect().top,
        }
      })

      expect(chosen.above).toHaveLength(2)
      await page.setViewportSize({ width: 390, height: 844 })

      for (const row of chosen.above)
        await expect
          .poll(async () => (await scroller.locator(`[data-timeline-key="${row.key}"]`).boundingBox())?.height)
          .toBeGreaterThan(row.height)
      const anchor = scroller.locator(`[data-timeline-key="${chosen.key}"]`)
      await testInfo.attach("reflow-held.png", { body: await page.screenshot(), contentType: "image/png" })
      expect((await anchor.boundingBox())?.y).toBeCloseTo(chosen.top, 0)
      await devtools.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] })
      await testInfo.attach("reflow-cancelled.png", { body: await page.screenshot(), contentType: "image/png" })
      expect((await anchor.boundingBox())?.y).toBeCloseTo(chosen.top, 0)
    })
  })
}

test("painted motion rejects a prompt whose pixels disappear", async ({ page }) => {
  await setupTimeline(page, {
    messages: [userMessage(), assistantMessage([textPart("prt_pixel_control", "Content.")])],
    viewport: { width: 390, height: 844 },
  })
  const timeline = page.locator('[data-slot="session-timeline-scroll"]')
  await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const prompt = timeline.locator('[data-timeline-row="UserMessage"]')
  await expect(prompt).toBeInViewport()
  await markPrompt(page)
  const view = (await timelineScroller(page).boundingBox())!
  const frames = [(await page.screenshot({ type: "jpeg" })).toString("base64")]
  // Negative control: a captured disappearance must fail even if the layout recovers.
  await prompt.evaluate((element) => (element.style.transform = "translateY(-500px)"))
  frames.push((await page.screenshot({ type: "jpeg" })).toString("base64"))
  await prompt.evaluate((element) => element.style.removeProperty("transform"))
  frames.push((await page.screenshot({ type: "jpeg" })).toString("base64"))
  const positions = await readPromptPositions(page, frames, view)
  expect(positions.map((position) => position.top !== null)).toEqual([true, false, true])
  expect(promptMotionIssues(positions)).toEqual([{ frame: 1, reason: "missing" }])
})

async function readFrom(page: Page, text: string) {
  const timeline = page.locator('[data-slot="session-timeline-scroll"]')
  const scroller = timelineScroller(page)
  await expect(timeline.locator("[data-timeline-virtual-content]")).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await scroller.evaluate((element) => {
    element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }))
    element.scrollTop = 0
  })
  const first = scroller.locator('[data-timeline-row="UserMessage"]')
  await expect(first).toBeInViewport()
  const start = await first.evaluate((element) => element.getBoundingClientRect().top)
  const anchor = scroller.getByText(text, { exact: true })
  await expect(anchor).toBeAttached()
  await expect(scroller.locator('[data-component="markdown"]:not([data-markdown-ready])')).toHaveCount(0)
  await anchor.evaluate((element) => {
    const root = element.closest("[data-scrollable]")!
    root.scrollTop += element.getBoundingClientRect().top - root.getBoundingClientRect().top - 8
  })
  await expect(anchor).toBeInViewport()

  return { timeline, scroller, anchor, start }
}

// Chromium flings a touchEnd that lands within 80 ms of a touchMove made within 40 ms of the previous one
// (ui/events/velocity_tracker), and CDP stamps an unstamped event when it arrives. A drag released as soon
// as a quick check passed then carried momentum past the position it asserts. Stamping the drag's
// touchStart and touchMoves 100 ms early, and its release from the same clock, makes the finger always
// rest at least 100 ms before it lifts.
function restingTimestamp() {
  return (Date.now() - 100) / 1000
}

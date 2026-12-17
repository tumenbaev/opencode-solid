import { expect, test, type Locator, type Page } from "@playwright/test"
import { pageMessagesFrom, provider, seed, sessionHref, type SeedInput } from "../utils/app"
import { browseFiles, openFileLauncher } from "../utils/side-panel"
import { fixture, mockStressTimeline } from "../utils/session-fixture"
import { userMessage, userText } from "../utils/timeline"
import { fileNode, mockWorkspace, type WorkspaceInput } from "../utils/workspace"

// The source and target sessions; the child session is not a home row.
const rows = 2

async function openStress(page: Page, extra: SeedInput = {}) {
  await seed(page, {
    usedProjects: { local: [fixture.project.id] },
    tabs: [fixture.sourceID, fixture.targetID],
    ...extra,
  })
}

test("mobile session tabs switch views and work with top navigation", async ({
  page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockStressTimeline(page, {
      fileList: () => [],
      pageMessages: pageMessagesFrom({
        ...fixture.messages,
        [fixture.sourceID]: fixture.messages[fixture.sourceID].filter((message) => message.type === "user"),
      }),
    })
    await openStress(page, {
      settings: { general: { mobileTitlebarPosition: "top" } },
    })
    await page.goto(sessionHref(fixture.targetID))

    const tabs = page.getByRole("tablist", { name: "Session view", exact: true })
    const navigation = page.locator('[data-slot="session-mobile-view-navigation"]')
    const more = tabs.getByRole("tab", { name: "More...", exact: true })
    const views = page.getByRole("dialog", { name: "More options", exact: true })
    const picker = tabs.getByRole("tab", { selected: true })

    const message = page.locator(
      `[data-timeline-row="UserMessage"][data-message-id="${fixture.expected.targetMessageIDs.at(-1)}"]`,
    )

    const composer = page.getByRole("textbox", { name: "Prompt", exact: true })
    await expect(picker).toHaveAccessibleName("Session")
    await expect(navigation).toHaveCount(1)
    await expect(message).toBeVisible()
    await expect(composer).toBeVisible()
    await expect(navigation).toMatchAriaSnapshot(`
      - button "${fixture.project.name}"
      - tablist "Session view":
        - tab "Session" [selected]
        - tab "Changes"
        - tab "Terminal"
        - tab "More..."
    `)
    await expect(tabs).toHaveCSS("padding-left", "0px")
    await expect(tabs).toHaveCSS("padding-right", "0px")
    const sessionTab = tabs.getByRole("tab", { name: "Session", exact: true })
    await expect(sessionTab.getByText("0.3K", { exact: true })).toHaveCSS("font-family", /monospace/)
    const project = navigation.getByRole("button", { name: fixture.project.name, exact: true })
    const buttons = tabs.getByRole("tab").or(project)
    await expect(buttons.filter({ has: page.locator("svg:visible") })).toHaveCount(4)
    await expect
      .poll(async () => {
        const bar = await navigation.boundingBox()
        const widths = await buttons.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width))

        return !!bar && widths.length === 5 && widths.every((width) => Math.abs(width - bar.width / 5) < 1)
      })
      .toBe(true)

    const titlebar = page.locator('[data-slot="titlebar-v2"]')
    await expect(titlebar).toHaveCSS("position", "sticky")
    await expect(titlebar).toHaveCSS("top", "0px")
    await expect(titlebar).toHaveCSS("padding-top", "0px")
    await expect(titlebar).toHaveCSS("height", "32px")

    await expect.poll(() => navigation.boundingBox()).toMatchObject({ x: 0, width: 390 })
    await expect
      .poll(async () => {
        const bar = await tabs.boundingBox()
        const input = await composer.boundingBox()
        const panel = await page.locator('[data-slot="session-chat-panel"]').boundingBox()

        if (!bar || !input || !panel) return false

        return Math.abs(bar.y - panel.y) <= 1 && bar.y + bar.height <= input.y
      })
      .toBe(true)
    await expect(page.locator("[data-session-title]")).toHaveCount(0)
    await expect(page.locator('[data-slot="mobile-tabs-trigger"]')).toContainText(fixture.expected.targetTitle)
    await page.getByRole("button", { name: "Tabs", exact: true }).click()
    const drawer = page.getByRole("dialog", { name: "Tabs", exact: true })
    await expect(drawer).toHaveAttribute("data-open", "")
    await expect(drawer).not.toHaveAttribute("data-transitioning")
    await expect(drawer.getByRole("button", { name: "Settings", exact: true })).toBeInViewport()
    await drawer.getByRole("button", { name: "Settings", exact: true }).click()
    await expect(page.getByTestId("settings-screen")).toBeVisible()
    await page.getByRole("button", { name: "Back to app", exact: true }).click()
    const controls = page.locator('[data-slot="composer-controls"]')
    const composerTabs = controls.getByRole("button", { name: "Tabs 2", exact: true })
    await expect(controls).toMatchAriaSnapshot(`
      - button "Tabs 2"
    `)
    await expect(controls).not.toContainText("0.3K")
    await composerTabs.press("Enter")
    await expect(drawer).toHaveAttribute("data-open", "")
    await expect(drawer).not.toHaveAttribute("data-transitioning")
    await expect(drawer.getByRole("button", { name: "Settings", exact: true })).toBeInViewport()
    await page.keyboard.press("Escape")
    await expect(drawer).toBeHidden()
    await expect(composerTabs).toBeFocused()

    await more.click()
    await expect(views).toBeVisible()
    await expect(more).toHaveAttribute("aria-expanded", "true")

    await expect(views.getByRole("button", { name: "Terminal", exact: true })).toHaveCount(0)

    for (const name of ["Files", "Usage", "Session details"])
      await expect(views.getByRole("button", { name, exact: true })).toBeVisible()
    await expect(views).not.toHaveAttribute("data-transitioning")
    await page.keyboard.press("Escape")
    await expect(views).toBeHidden()
    await expect(more).toHaveAttribute("aria-expanded", "false")
    await expect(more).toBeFocused()
    await expect(picker).toHaveAccessibleName("Session")
    await more.press("Enter")
    await views.getByRole("button", { name: "Usage", exact: true }).click()
    await expect(views).toBeHidden()
    await expect(picker).toHaveAccessibleName("More...")
    await expect(page.getByText("Total Cost", { exact: true })).toBeVisible()
    const usage = page.locator('[data-slot="session-usage-content"]')
    await expect(usage).toHaveCSS("padding-top", "16px")
    await expect(usage).toHaveCSS("padding-inline-start", "16px")
    await expect(usage).toHaveCSS("padding-inline-end", "16px")
    await expect(composer).toBeHidden()

    await more.click()
    await expect(views.getByRole("button", { name: "Usage", exact: true })).toHaveAttribute("aria-pressed", "true")
    await expect(views.getByRole("button", { name: "Status", exact: true })).toHaveCount(0)
    await views.evaluate((element) => element.setAttribute("data-drawer-probe", "single"))
    await views.getByRole("button", { name: "Session details", exact: true }).click()
    const details = page.getByRole("dialog", { name: "Session details", exact: true })
    await expect(details).toHaveAttribute("data-drawer-probe", "single")
    await expect(page.getByRole("dialog")).toHaveCount(1)
    await expect(page.locator('[data-slot="mobile-drawer-overlay"]')).toHaveCount(1)
    await expect(details.locator('[data-slot="mobile-panel-header"]')).toHaveCount(0)
    await expect(details.getByRole("button", { name: "Close", exact: true })).toHaveCount(0)
    await expect(details.getByRole("heading", { name: "Session details", exact: true })).toHaveCSS("width", "1px")
    await expect(details.getByRole("button", { name: "Local repository", exact: true })).toHaveCount(0)
    await expect(details.getByRole("button", { name: "No changes", exact: true })).toHaveCount(0)
    await expect(details.getByRole("button", { name: "MCP", exact: true })).toBeVisible()
    await page.locator('[data-slot="mobile-drawer-overlay"]').click({ position: { x: 10, y: 10 } })
    await expect(details).toBeHidden()
    await expect(more).toBeFocused()
    await more.click()
    await views.getByRole("button", { name: "Session details", exact: true }).click()
    await expect(details.getByRole("heading", { name: "Extensions", exact: true })).toBeVisible()
    await expect(details).not.toHaveAttribute("data-transitioning")
    await page.keyboard.press("Escape")
    await expect(details).toBeHidden()
    await expect(more).toBeFocused()
    await sessionTab.click()
    await project.click()
    const projectMenu = page.locator('[data-slot="session-location-card"]')
    await projectMenu.getByRole("menuitem", { name: "Local repository", exact: true }).click()
    const destinations = page.getByRole("menu", { name: "Local repository", exact: true })
    await expect(destinations).toBeInViewport({ ratio: 1 })
    await destinations.getByRole("menuitem", { name: "New worktree", exact: true }).press("ArrowLeft")
    await expect(destinations).toBeHidden()
    await projectMenu.getByRole("menuitem", { name: "No changes", exact: true }).click()
    await expect(projectMenu).toBeHidden()
    await expect(picker).toHaveAccessibleName("Changes")
    await expect(page.getByText("No uncommitted changes yet", { exact: true })).toBeVisible()
    await expect(page.locator('[data-slot="session-review-header"]')).toHaveCSS("height", "40px")
    await expect(page.locator('[data-slot="session-review-header"]')).toHaveCSS("padding-left", "8px")
    await expect(composer).toBeHidden()

    await more.click()
    await views.getByRole("button", { name: "Files", exact: true }).click()
    await expect(views).toBeHidden()
    await expect(picker).toHaveAccessibleName("More...")
    await expect(page.getByRole("combobox", { name: "Filter files", exact: true })).toBeVisible()
    await expect(composer).toBeHidden()

    await more.click()
    await expect(views.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("Escape")
    await expect(views).toBeHidden()
    await sessionTab.click()
    await expect(message).toBeVisible()

    // The view resets to Session whenever the routed session changes, including through Home.
    const trigger = page.locator('[data-slot="mobile-tabs-trigger"]')

    const openTabs = async () => {
      await trigger.click()
      await expect(drawer).not.toHaveAttribute("data-transitioning")
    }

    const openTab = async (title: string) => {
      await openTabs()
      await drawer.locator('[data-slot="tab-link"]').filter({ hasText: title }).click()
      await expect(drawer).toBeHidden()
      await expect(trigger).toContainText(title)
    }

    await more.click()
    await views.getByRole("button", { name: "Usage", exact: true }).click()
    await expect(page.getByText("Total Cost", { exact: true })).toBeVisible()
    await openTab(fixture.expected.sourceTitle)
    await expect(picker).toHaveAccessibleName("Session")
    await expect(
      page.locator(`[data-timeline-row="UserMessage"][data-message-id="${fixture.expected.sourceMessageIDs.at(-1)}"]`),
    ).toBeVisible()
    await expect(sessionTab).toHaveText("...")
    await more.click()
    await views.getByRole("button", { name: "Files", exact: true }).click()
    await expect(picker).toHaveAccessibleName("More...")
    await openTab(fixture.expected.targetTitle)
    await expect(picker).toHaveAccessibleName("Session")
    await expect(sessionTab).toHaveText("0.3K")
    await openTab(fixture.expected.sourceTitle)
    await expect(picker).toHaveAccessibleName("Session")
    await more.click()
    await views.getByRole("button", { name: "Files", exact: true }).click()
    await expect(picker).toHaveAccessibleName("More...")
    await openTabs()
    await drawer.getByRole("button", { name: "Home", exact: true }).click()
    await expect(page).toHaveURL("/")
    await expect(drawer).toBeHidden()
    await openTab(fixture.expected.sourceTitle)
    await expect(picker).toHaveAccessibleName("Session")

    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(picker).toBeHidden()
    await expect(page.locator("[data-session-title]")).toBeVisible()
})

test("mobile session tabs sit below the composer with bottom navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStressTimeline(page, { fileList: () => [] })
  await openStress(page, { settings: { general: { mobileTitlebarPosition: "bottom" } } })
  await page.goto(sessionHref(fixture.targetID))

  const tabs = page.getByRole("tablist", { name: "Session view", exact: true })
  const navigation = page.locator('[data-slot="session-mobile-view-navigation"]')

  const message = page.locator(
    `[data-timeline-row="UserMessage"][data-message-id="${fixture.expected.targetMessageIDs.at(-1)}"]`,
  )

  await expect(tabs.getByRole("tab", { name: "Terminal", exact: true })).toBeVisible()
  await expect(navigation).toHaveCount(1)
  await expect(message).toBeVisible()
  await expect(page.locator("[data-session-title]")).toHaveCount(0)
  await expect
    .poll(async () => {
      const bar = await tabs.boundingBox()
      const dock = await page.locator('[data-component="session-composer-dock"]').boundingBox()
      const panel = await page.locator('[data-slot="session-chat-panel"]').boundingBox()

      if (!bar || !dock || !panel) return false

      return bar.y >= dock.y + dock.height && Math.abs(bar.y + bar.height - panel.y - panel.height) <= 1
    })
    .toBe(true)
})

test("the project menu's changes row switches the view and keeps the side tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockStressTimeline(page, {
    fileList: (path) => (path ? [] : [fileNode(fixture.directory, "README.md")]),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
  })
  await openStress(page)
  await page.goto(sessionHref(fixture.targetID))

  // One click previews the file in place of the Open file tab.
  const panel = page.locator("#review-panel")
  const readme = panel.getByRole("tab", { name: "README.md", exact: true })
  await page.getByRole("button", { name: "Toggle review", exact: true }).click()
  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(readme).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByRole("tab", { name: "Open file", exact: true })).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  const tabs = page.getByRole("tablist", { name: "Session view", exact: true })
  const more = tabs.getByRole("tab", { name: "More...", exact: true })
  const views = page.getByRole("dialog", { name: "More options", exact: true })
  const navigation = page.locator('[data-slot="session-mobile-view-navigation"]')
  await navigation.getByRole("button", { name: fixture.project.name, exact: true }).click()
  const projectMenu = page.locator('[data-slot="session-location-card"]')
  await projectMenu.getByRole("menuitem", { name: "No changes", exact: true }).click()
  await expect(projectMenu).toBeHidden()
  await expect(tabs.getByRole("tab", { selected: true })).toHaveAccessibleName("Changes")
  await more.click()
  await views.getByRole("button", { name: "Files", exact: true }).click()
  await expect(
    page.getByRole("tablist", { name: "Open files", exact: true }).getByRole("tab", { name: "README.md", exact: true }),
  ).toHaveAttribute("aria-selected", "true")

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(readme).toHaveAttribute("aria-selected", "true")

  // After a reload forgets the preview, a stored Open file tab is still the slot a narrow-screen file open replaces.
  const launcher = panel.getByRole("tab", { name: "Open file", exact: true })
  await browseFiles(page)
  await expect(launcher).toHaveAttribute("aria-selected", "true")
  // The launcher opens beside the preview; closing the file leaves only the launcher stored.
  await readme.click({ button: "middle" })
  await expect(readme).toHaveCount(0)
  await expect(launcher).toHaveAttribute("aria-selected", "true")
  await page.reload()
  await expect(launcher).toHaveAttribute("aria-selected", "true")
  await page.setViewportSize({ width: 390, height: 844 })
  await more.click()
  await views.getByRole("button", { name: "Files", exact: true }).click()
  const files = page.locator('[data-slot="session-mobile-files"]')
  await files.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(files.getByText("contents:README.md", { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(readme).toHaveAttribute("aria-selected", "true")
  await expect(launcher).toHaveCount(0)
})

test("a narrow-screen palette pick keeps the view, and the side region shows the file when wide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockStressTimeline(page, {
    fileList: (path) => (path ? [] : [fileNode(fixture.directory, "README.md")]),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    findFiles: ({ query }) => ("README.md".includes(query) ? [fileNode(fixture.directory, "README.md")] : []),
    persistentPty: {},
  })
  await openStress(page)
  await page.goto(sessionHref(fixture.targetID))

  const tabs = page.getByRole("tablist", { name: "Session view", exact: true })
  const terminal = page.locator("#terminal-panel")
  await tabs.getByRole("tab", { name: "Terminal", exact: true }).click()
  await expect(terminal.locator("textarea")).toBeEditable()
  await page.keyboard.press("ControlOrMeta+p")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("combobox").fill("README")
  await dialog.getByRole("option", { name: "/ README.md", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(tabs.getByRole("tab", { selected: true })).toHaveAccessibleName("Terminal")
  await expect(terminal).toBeVisible()

  await page.setViewportSize({ width: 1280, height: 900 })
  const panel = page.locator("#review-panel")
  await expect(panel.getByRole("tab", { name: "README.md", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:README.md", { exact: true })).toBeVisible()
})

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test.beforeEach(async ({ page }) => {
    await mockStressTimeline(page)
    await openStress(page)
    await page.goto("/")
    await expect(page.locator('[data-component="home-session-row"]')).toHaveCount(rows)
  })

  test("mobile project selection and drawer navigation preserve session identity", async ({ page }) => {
    const projects = page.getByRole("button", { name: "Projects", exact: true })
    await projects.click()
    const picker = page.getByRole("dialog", { name: "Projects", exact: true })
    await expect(picker.getByRole("button", { name: "All projects", exact: true })).toBeVisible()
    await picker.getByRole("button", { name: new RegExp(` ${fixture.project.name}$`) }).click()
    await expect(picker).toBeHidden()
    await expect(projects).toContainText(fixture.project.name)

    const trigger = page.locator('[data-slot="mobile-tabs-trigger"]')
    const drawer = page.locator('[data-slot="mobile-tabs-drawer"]')
    await trigger.click()
    await expect(trigger).toHaveAttribute("aria-expanded", "true")
    await expect(drawer.locator('[data-slot="tab-project"]')).toHaveCount(0)
    const home = drawer.getByRole("button", { name: "Home", exact: true })
    const newSession = drawer.getByRole("button", { name: "New session", exact: true })
    const settings = drawer.getByRole("button", { name: "Settings", exact: true })
    await expect(settings).toBeVisible()
    await expect(drawer.getByRole("button", { name: "Help", exact: true })).toHaveCount(0)
    const bounds = await drawer.boundingBox()
    expect(bounds).not.toBeNull()
    const width = bounds!.width / 3
    for (const [index, button] of [home, newSession, settings].entries()) {
      await expect(button).toHaveText("")
      const box = await button.boundingBox()
      expect(box?.height).toBe(56)
      expect(box?.width).toBeCloseTo(width, 1)
      expect(box?.x).toBeCloseTo(bounds!.x + index * width, 1)
    }

    await drawer.locator('[data-slot="tab-link"]').filter({ hasText: fixture.expected.sourceTitle }).click()
    await expect(page).toHaveURL(new RegExp(`/session/${fixture.sourceID}$`))
    await expect(drawer).toBeHidden()
    await expect(trigger).toContainText(fixture.expected.sourceTitle)
    await expect(page.getByRole("tab", { name: "Session", exact: true, selected: true })).toBeVisible()
    await expect(trigger).toBeFocused()
    await trigger.getByText(fixture.expected.sourceTitle, { exact: true }).tap()
    await expect(settings).toBeInViewport()
    await page.keyboard.press("Escape")
    await expect(drawer).toBeHidden()
    await tapTimelineBottom(page, "left")
    await home.click()
    await expect(page).toHaveURL("/")
    await expect(drawer).toBeHidden()
    await expect(page.locator('[data-component="home-session-row"]')).toHaveCount(rows)
  })

  test("mobile settings section menu stays above a full-width panel", async ({ page }) => {
    await page.locator('[data-slot="mobile-tabs-trigger"]').click()
    await page
      .locator('[data-slot="mobile-tabs-drawer"]')
      .getByRole("button", { name: "Settings", exact: true })
      .click()
    const settings = page.getByTestId("settings-screen")
    const menu = settings.getByRole("button", { name: "Preferences", exact: true })
    const panel = settings.getByRole("tabpanel")
    await expect(settings.getByRole("heading", { name: "General", exact: true })).toBeVisible()
    await expect(page).toHaveURL("/settings")
    await expect(menu).toBeVisible()
    await menu.click()
    await expect(page.getByRole("menuitemradio", { name: "Preferences", exact: true })).toBeChecked()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menuitemradio", { name: "Preferences", exact: true })).toBeHidden()
    await expect(settings).toBeVisible()
    await menu.click()
    await page.getByRole("menuitemradio", { name: "Models", exact: true }).click()
    await expect(settings.getByRole("heading", { name: "Models", exact: true })).toBeVisible()
    await expect(settings.getByRole("button", { name: "Models", exact: true })).toBeVisible()
    await expect(settings.getByRole("switch", { name: "Claude Opus 4.6", exact: true })).toBeAttached()
    await expect
      .poll(async () => {
        const navigation = await settings.getByRole("button", { name: "Models", exact: true }).boundingBox()
        const content = await panel.boundingBox()

        return !!navigation && !!content && navigation.y + navigation.height <= content.y
      })
      .toBe(true)
    await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBeGreaterThan(350)
    await settings.getByRole("button", { name: "Back to app", exact: true }).click()
    await expect(page).toHaveURL("/")
    await expect(settings).toBeHidden()
    await expect(page.locator('[data-component="home-session-row"]')).toHaveCount(rows)
  })

  test.describe("tab drawer", () => {
    test.beforeEach(async ({ page }) => {
      await page.locator('[data-slot="mobile-tabs-trigger"]').click()
      await expect(page.locator('[data-slot="mobile-tabs-drawer"]')).toBeVisible()
      const drawer = page.locator('[data-slot="mobile-drawer-content"]')
      await expect
        .poll(() => drawer.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m42))
        .toBe(0)
      await expect(drawer).not.toHaveAttribute("data-transitioning")
    })

    test("reorders session tabs with touch", async ({ page }) => {
      const tabs = page.locator('[data-slot="vertical-tabs"] a')
      await expect(tabs).toContainText([fixture.expected.sourceTitle, fixture.expected.targetTitle])
      const target = tabs.filter({ hasText: fixture.expected.targetTitle })
      const source = tabs.filter({ hasText: fixture.expected.sourceTitle })
      const targetBox = await target.boundingBox()
      const sourceBox = await source.boundingBox()
      expect(targetBox).not.toBeNull()
      expect(sourceBox).not.toBeNull()

      await touchDrag(page, source, {
        from: { x: sourceBox!.x + sourceBox!.width / 2, y: sourceBox!.y + sourceBox!.height / 2 },
        to: { x: targetBox!.x + targetBox!.width / 2, y: targetBox!.y + targetBox!.height / 2 },
      })

      await expect(tabs).toContainText([fixture.expected.targetTitle, fixture.expected.sourceTitle])
    })

    test("dismisses a touch context menu by tapping outside", async ({ page }) => {
      const drawer = page.locator('[data-slot="mobile-tabs-drawer"]')
      const tab = drawer.locator('[data-slot="tab-link"]').filter({ hasText: fixture.expected.sourceTitle })
      const homeBox = await drawer.getByRole("button", { name: "Home", exact: true }).boundingBox()
      const box = await tab.boundingBox()
      expect(homeBox).not.toBeNull()
      expect(box).not.toBeNull()
      const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
      const touch = { pointerType: "touch", pointerId: 1, isPrimary: true, clientX: point.x, clientY: point.y }

      await tab.dispatchEvent("pointerdown", touch)
      const rename = page.getByRole("menuitem", { name: "Rename", exact: true })
      await expect(rename).toBeVisible()
      await expect(drawer).toBeVisible()
      await tab.filter({ visible: true }).dispatchEvent("pointerup", touch)

      await page.touchscreen.tap(homeBox!.x + homeBox!.width / 2, homeBox!.y + homeBox!.height / 2)
      await expect(rename).toBeHidden()
      await expect(drawer).toBeVisible()
    })
  })
})

async function tapTimelineBottom(page: Page, side: "left" | "right") {
  const timeline = page.locator('[data-slot="session-timeline-scroll"]')
  await expect(timeline).toBeVisible()
  const box = await timeline.boundingBox()
  if (!box) throw new Error("The conversation has no visible bounds")
  await timeline.tap({ position: { x: box.width * (side === "left" ? 0.25 : 0.75), y: box.height - 50 } })
}

test.describe("immersive reading", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  const id = "ses_immersive_reading"

  // Chromium touch emulation has no software keyboard. Reproduce the visual viewport change it causes.
  async function keyboard(page: Page, visible: boolean) {
    await page.evaluate((visible) => {
      const viewport = window.visualViewport!
      Object.defineProperty(viewport, "height", {
        configurable: true,
        value: document.documentElement.clientHeight - (visible ? 310 : 0),
      })
      viewport.dispatchEvent(new Event("resize"))
    }, visible)
  }

  async function openReader(
    page: Page,
    options: Pick<
      WorkspaceInput,
      "onPermissionReply" | "onPrompt" | "onFileWrite" | "provider" | "sessionStatus" | "seed"
    > = {},
  ) {
    const text = "A transcript to read"
    const { push, directory } = await mockWorkspace(page, {
      name: "ImmersiveReading",
      sessions: [{ id, title: "Reading session" }],
      pageMessages: () => ({ items: [userMessage([userText(text)])] }),
      ...options,
    })
    await page.goto(sessionHref(id))
    const message = page.getByText(text, { exact: true })
    const editor = page.locator('[data-component="composer-editor"]')
    await expect(message).toBeVisible()
    await expect(editor).toBeAttached()
    await expect(editor).toBeHidden()

    return { push, directory, message, editor }
  }

  test("bottom taps reveal the composer or tabs, and dismissing preserves the draft", async ({ page }) => {
    const { push, directory, message, editor } = await openReader(page, { onPermissionReply: () => {} })
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await expect(page.locator('[data-slot="composer-touch-bar"]')).toBeVisible()
    await editor.fill("Keep this drat")
    await editor.press("ArrowLeft")
    await message.tap()
    await expect(editor).toBeHidden()

    await push([
      {
        id: "evt_immersive_permission",
        created: 1700000001000,
        location: { directory },
        type: "permission.asked",
        data: { id: "per_immersive", sessionID: id, action: "shell", resources: ["git status"], metadata: {} },
      },
    ])
    const allow = page.getByRole("button", { name: "Allow once" })
    await allow.tap()
    await expect(allow).toBeHidden()
    await expect(page.locator('[data-component="session-composer-dock"]')).toBeHidden()

    await tapTimelineBottom(page, "left")
    const drawer = page.getByRole("dialog", { name: "Tabs", exact: true })
    await expect(drawer).toBeVisible()
    await expect(editor).toBeHidden()
    await page.keyboard.press("Escape")
    await expect(drawer).toBeHidden()
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText("Keep this drat")
    await page.keyboard.insertText("f")
    await expect(editor).toHaveText("Keep this draft")
  })

  test("closing the keyboard after typing returns to reading without losing the draft", async ({ page }) => {
    const { editor } = await openReader(page)
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await editor.fill("Keep writing")
    await keyboard(page, true)
    await editor.blur()
    await keyboard(page, false)
    await expect(editor).toBeHidden()
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText("Keep writing")
    await keyboard(page, true)
    // Some browsers leave the editor focused when the software keyboard is dismissed.
    await keyboard(page, false)
    await expect(editor).toBeHidden()
  })

  test("selecting and dismissing pickers resume writing at the caret", async ({ page }) => {
    const { editor, message } = await openReader(page, {
      provider: provider({ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta", variants: { high: {} } }),
    })
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await editor.fill("Keep writin!")
    await editor.press("ArrowLeft")
    await keyboard(page, true)
    const model = page.locator('[data-action="composer-model"]')
    await expect(model).toContainText("Alpha")
    await model.tap()
    const picker = page.getByRole("dialog", { name: "Select model", exact: true })
    await expect(picker.locator('[data-slot="model-selector-drawer"]')).toBeFocused()
    await keyboard(page, false)
    await expect(editor).toBeVisible()
    const search = picker.getByRole("searchbox", { name: "Search models", exact: true })
    await search.tap()
    await expect(search).toBeFocused()
    await keyboard(page, true)
    await search.fill("Beta")
    await keyboard(page, false)
    await expect(editor).toBeVisible()
    await picker.getByRole("button", { name: /Beta/ }).tap()
    await expect(picker).toBeHidden()
    await expect(model).toContainText("Beta")
    await expect(editor).toBeFocused()
    await keyboard(page, true)
    await model.tap()
    await expect(picker).toBeInViewport({ ratio: 1 })
    await expect(picker).not.toHaveAttribute("data-transitioning")
    await keyboard(page, false)
    await page.locator('[data-slot="mobile-drawer-overlay"]').tap({ position: { x: 10, y: 10 } })
    await expect(picker).toBeHidden()
    await expect(editor).toBeFocused()
    await keyboard(page, true)
    const variant = page.getByRole("button", { name: "Choose model variant", exact: true })
    await variant.tap()
    const variants = page.getByRole("dialog", { name: "Choose model variant", exact: true })
    await expect(variants).toBeVisible()
    await keyboard(page, false)
    await variants.getByRole("button", { name: "high", exact: true }).tap()
    await expect(variants).toBeHidden()
    await expect(variant).toHaveText("high")
    await expect(editor).toBeFocused()
    await page.keyboard.insertText("g")
    await expect(editor).toHaveText("Keep writing!")
    await expect(page.locator('[data-slot="composer-touch-bar"]')).toBeVisible()
    await message.tap()
    await expect(editor).toBeHidden()
  })

  test("removing the last attachment restores the editor and caret even if focus was lost", async ({ page }) => {
    const { editor } = await openReader(page, { onFileWrite: () => {} })
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await editor.fill("Check thi!")
    await editor.press("ArrowLeft")
    await keyboard(page, true)
    const chooser = page.waitForEvent("filechooser")
    await page.getByRole("button", { name: "Add images and files", exact: true }).tap()
    const files = await chooser
    await keyboard(page, false)
    await expect(editor).toBeVisible()
    await files.setFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Notes"),
    })
    const attachments = page.locator('[data-component="composer-attachments"]')
    const remove = attachments.getByRole("button", { name: "Remove attachment", exact: true })
    await expect(remove).toBeVisible()
    await expect(editor).toBeFocused()
    await editor.blur()
    await remove.tap()
    await expect(attachments).toHaveCount(0)
    await expect(editor).toBeFocused()
    await page.keyboard.insertText("s")
    await expect(editor).toHaveText("Check this!")
  })

  test("sending while running hides the composer and header Stop interrupts the session", async ({ page }) => {
    const prompts: unknown[] = []
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 34 } })
    const { editor } = await openReader(page, {
      seed: { settings: { general: { mobileTitlebarPosition: "bottom" } } },
      sessionStatus: { [id]: { type: "running" } },
      onPrompt: ({ body }) => void prompts.push(body.text),
    })
    const stop = page.getByRole("button", { name: "Stop session", exact: true })
    const tabs = page.getByRole("tablist", { name: "Session view", exact: true })
    await expect.poll(() => tabs.evaluate((el) => innerHeight - el.getBoundingClientRect().bottom)).toBe(34)
    await expect.poll(() => stop.boundingBox()).toMatchObject({ width: 44, height: 40 })
    const initial = await stop.boundingBox()
    expect(initial!.y).toBeLessThan(8)
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await expect(page.locator('[data-action="composer-stop"]')).toBeHidden()
    await editor.fill("Check the logs")
    await page.locator('[data-slot="composer-touch-bar"]').getByRole("button", { name: "Steer", exact: true }).tap()
    await expect.poll(() => prompts).toEqual(["Check the logs"])
    await expect(editor).toBeHidden()
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
    await editor.fill("Keep writing")
    await expect.poll(() => stop.boundingBox()).toEqual(initial)
    const interrupted = page.waitForRequest(
      (request) => request.method() === "POST" && new URL(request.url()).pathname === `/api/session/${id}/interrupt`,
    )
    // The lower edge of the touch target must not be clipped by the shorter titlebar row.
    await stop.tap({ position: { x: 22, y: 38 } })
    await interrupted
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText("Keep writing")
  })

  test("switching off immersive reading restores the composer without reloading", async ({ page }) => {
    const { message, editor } = await openReader(page)
    await tapTimelineBottom(page, "left")
    await page.getByRole("dialog", { name: "Tabs", exact: true }).getByRole("button", { name: "Settings" }).tap()
    const settings = page.getByTestId("settings-screen")
    const control = settings.locator('[data-action="settings-immersive-reading"]')
    const toggle = control.getByRole("switch")
    await expect(toggle).toBeChecked()
    await control.locator('[data-slot="switch-control"]').tap()
    await expect(toggle).not.toBeChecked()
    await settings.getByRole("button", { name: "Back to app", exact: true }).tap()
    await expect(message).toBeVisible()
    await expect(editor).toBeVisible()
  })

  test("phone landscape keeps immersive reading above the narrow breakpoint", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 })
    const { editor } = await openReader(page)
    await tapTimelineBottom(page, "right")
    await expect(editor).toBeFocused()
  })
})

async function touchDrag(
  page: Page,
  source: Locator,
  input: { from: { x: number; y: number }; to: { x: number; y: number } },
) {
  const client = await page.context().newCDPSession(page)
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...input.from, id: 1 }] })
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: (input.from.x + input.to.x) / 2, y: (input.from.y + input.to.y) / 2, id: 1 }],
  })
  await expect(source).toHaveCount(2)
  await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...input.to, id: 1 }] })
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
}

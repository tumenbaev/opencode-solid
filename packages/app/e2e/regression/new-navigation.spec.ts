import { expect, test, type Page } from "@playwright/test"
import type { OpenCodeEvent } from "@opencode/client/promise"
import { SERVER, sessionHref } from "../utils/app"
import { mockWorkspace } from "../utils/workspace"
import { expectSessionTitle } from "../utils/waits"

const a = { id: "ses_nav_a", title: "Nav A session" }

const b = { id: "ses_nav_b", title: "Nav B session" }

const c = { id: "ses_nav_c", title: "Nav C session" }

// Newest first: A, then B, then C.
const dated = [
  { ...a, created: Date.UTC(2026, 0, 3) },
  { ...b, created: Date.UTC(2026, 0, 2) },
  { ...c, created: Date.UTC(2026, 0, 1) },
]

async function openSettings(page: Page, tab: "Preferences" | "Experimental") {
  const mac = await page.evaluate(() => /(Mac|iPod|iPhone|iPad)/.test(navigator.platform))
  await page.keyboard.press(mac ? "Meta+," : "Control+,")
  const settings = page.getByTestId("settings-screen")
  await expect(settings).toBeVisible()
  await settings.getByRole("tab", { name: tab, exact: true }).click()

  return settings
}

test("legacy Customize settings migrate to the sessions list at startup", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavCustomize",
    sessions: [
      { ...a, created: Date.now() - 60_000 },
      { ...b, created: Date.now() - 120_000 },
    ],
    seed: { settings: { appearance: { tabLayout: "vertical" }, general: { sidebarOrganize: "customize" } } },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  await expect(list).toBeVisible()
  await expect(list.locator('[data-section^="project:"]').getByText(b.title, { exact: true })).toBeVisible()
  const settings = await openSettings(page, "Experimental")
  await expect(settings.getByText("Organize vertical sidebar", { exact: true })).toHaveCount(0)
  await expect(settings.getByRole("switch", { name: "New navigation", exact: true })).toHaveCount(0)
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  await page.reload()
  await expect(list.locator('[data-section^="project:"]').getByText(b.title, { exact: true })).toBeVisible()
})

test("desktop defaults to the Sessions sidebar without a layout selector", async ({ page }) => {
  await mockWorkspace(page, { name: "NavDefault", sessions: [a, b] })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  await expect(list.locator('[data-section^="project:"]').getByText(b.title, { exact: true })).toBeVisible()
  const grouping = list.getByRole("button", { name: "Group sessions", exact: true })
  const settingsButton = list.getByRole("button", { name: "Settings", exact: true })
  await expect(grouping).toBeVisible()
  await expect(settingsButton).toBeVisible()
  expect((await grouping.boundingBox())!.y).toBe((await settingsButton.boundingBox())!.y)
  const settings = await openSettings(page, "Preferences")
  await expect(settings.locator('[data-action="settings-navigation-mode"]')).toHaveCount(0)
  await expect(settings.locator('[data-action="settings-navigation-tab-position"]')).toHaveCount(0)
})

test("discarding the last draft keeps the Sessions sidebar usable", async ({ page }) => {
  await mockWorkspace(page, { name: "NavDraft", sessions: [a, b, c] })
  await page.goto("/")
  const list = page.locator('[data-component="navigation-list"]')
  await list.getByRole("button", { name: "New session", exact: true }).click()
  const editor = page.locator('[data-component="composer-editor"]')
  await expect(editor).toBeEditable()
  await editor.pressSequentially("Draft")
  const draft = list.locator("[data-draft]")
  await expect(draft.getByText("Draft", { exact: true })).toBeVisible()
  await draft.hover()
  await draft.getByRole("button", { name: "Discard draft" }).click()
  await expect(draft).toHaveCount(0)
  await expect(list.locator("[data-row][data-selected]")).toContainText(c.title)
})

test.describe("Mobile Sessions", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 720 } })

  test("a long press offers actions and one tap opens a session from Home or the drawer", async ({ page }) => {
    await mockWorkspace(page, { name: "NavMobile", sessions: dated, seed: { tabs: [a.id] } })
    await page.goto("/")
    const home = page.locator('[data-slot="mobile-sessions-home"]')
    const target = home.getByText(a.title, { exact: true })
    await target.tap({ trial: true })
    const { x, y, width, height } = (await target.boundingBox())!
    const touch = await page.context().newCDPSession(page)
    // Hold until the menu opens, then release so the browser can send compatibility mouse events.
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
    })
    const pin = page.getByRole("menuitem", { name: "Pin", exact: true })
    await expect(pin).toBeVisible()
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await pin.tap()
    const pinned = home.locator('[data-section="pinned"]').getByText(a.title, { exact: true })
    await expect(pinned).toBeVisible()
    await pinned.tap()
    await expectSessionTitle(page, a.title)

    await page.locator('[data-slot="mobile-tabs-trigger"]').tap()
    const drawer = page.locator('[data-slot="mobile-tabs-drawer"]')
    const row = drawer.locator('[data-slot="navigation-row"]').filter({ hasText: b.title })
    await expect(row).toBeVisible()
    await expect(row.getByRole("button", { name: "Pin", exact: true })).toBeHidden()
    await row.tap()
    await expectSessionTitle(page, b.title)
    await expect(drawer).toBeHidden()
    await expect(page.locator('[data-slot="mobile-tab-title"]')).toHaveText(b.title)
  })
})

test("mobile Home and drawer persist grouping independently, sharing Home grouping with desktop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await mockWorkspace(page, { name: "NavMobileGrouping", sessions: dated })
  await page.goto("/")
  const homeList = page.locator('[data-component="navigation-list"]')
  const homeToggle = page.locator('[data-action="navigation-toggle-grouping"]')
  await expect(homeList.locator('[data-section^="project:"]').getByText(a.title, { exact: true })).toBeVisible()
  await expect(homeToggle).toHaveAttribute("aria-pressed", "true")
  await expect(homeToggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
  await homeToggle.click()
  await expect(homeToggle).toHaveAttribute("aria-pressed", "false")
  await expect(homeList.locator('[data-section^="project:"]')).toHaveCount(0)
  await homeList.locator('[data-slot="navigation-row"]').filter({ hasText: a.title }).click()
  await expectSessionTitle(page, a.title)

  const drawer = page.locator('[data-slot="mobile-tabs-drawer"]')
  await page.locator('[data-slot="mobile-tabs-trigger"]').click()
  const drawerToggle = drawer.locator('[data-action="navigation-toggle-grouping"]')
  await expect(drawerToggle).toHaveAttribute("aria-pressed", "false")
  await drawer.locator(`a[href="${sessionHref(c.id)}"]`).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  const pinned = page.locator('[data-section="pinned"]').getByText(c.title, { exact: true })
  await expect(pinned).toBeVisible()
  await drawerToggle.click()
  await expect(drawerToggle).toHaveAttribute("aria-pressed", "true")
  await expect(drawer.locator('[data-section^="project:"]').getByText(b.title, { exact: true })).toBeVisible()
  await drawer.locator('[data-slot="navigation-row"]').filter({ hasText: b.title }).click()
  await expectSessionTitle(page, b.title)

  await page.reload()
  await expectSessionTitle(page, b.title)
  await page.locator('[data-slot="mobile-tabs-trigger"]').click()
  await expect(drawerToggle).toHaveAttribute("aria-pressed", "true")
  await expect(drawerToggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
  const project = page.locator(
    '[data-section^="project:"] [data-slot="navigation-section-header"] > button[aria-expanded]',
  )
  await project.click()
  await expect(project).toHaveAttribute("aria-expanded", "false")
  await page.keyboard.press("Escape")
  await expect(drawer).toBeHidden()
  await page.goBack()
  await expect(page).toHaveURL("/")
  await expect(homeToggle).toHaveAttribute("aria-pressed", "false")
  await expect(pinned).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(page.getByRole("complementary").getByRole("button", { name: "Group sessions" })).toHaveAttribute(
    "aria-pressed",
    "false",
  )
  await expect(page.locator('[data-component="navigation-list"] [data-section^="project:"]')).toHaveCount(0)
  await homeToggle.click()
  await expect(project).toHaveAttribute("aria-expanded", "false")
  await expect(pinned).toBeVisible()
})

test("mobile Home More opens All sessions and Automations", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await mockWorkspace(page, { name: "NavMobileMore", sessions: dated })
  await page.goto("/")
  await expect(page.getByRole("button", { name: "New session", exact: true })).toBeVisible()
  await page.locator('[data-action="mobile-navigation-more"]').click()
  const more = page.locator('[data-slot="mobile-navigation-more"]')
  await expect(more.getByRole("button", { name: "Automations", exact: true })).toBeVisible()
  await expect(more.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
  await more.getByRole("button", { name: "All sessions", exact: true }).click()
  await expect(page).toHaveURL("/sessions")
  const search = page.locator('[data-slot="home-session-search-field"] input')
  await search.fill(b.title)
  await expect(page.locator('[data-component="home-session-row"]')).toContainText(b.title)
  await page.goBack()
  await expect(page).toHaveURL("/")
  await expect(page.locator('[data-component="navigation-list"]')).toBeVisible()
  await page.getByRole("button", { name: "More options", exact: true }).click()
  await more.getByRole("button", { name: "Automations", exact: true }).click()
  await expect(page).toHaveURL("/automations")
  await expect(page.locator('[data-slot="mobile-tab-title"]')).toHaveText("Automations")
})

test("mobile Home keeps its place while a new draft and the drawer are used", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 660 })
  const sessions = Array.from({ length: 36 }, (_, index) => ({
    id: `ses_mobile_scroll_${index}`,
    title: `Mobile scroll ${index}`,
    created: Date.now() - index * 60_000,
  }))
  await mockWorkspace(page, { name: "NavMobileScroll", sessions })
  await page.goto("/")
  const home = page.locator('[data-slot="mobile-sessions-home"]')
  const list = home.locator('[data-slot="navigation-scroll"]')
  const target = list.getByText(sessions[25].title, { exact: true })
  await target.scrollIntoViewIfNeeded()
  await expect(target).toBeInViewport()
  const offset = await list.evaluate((el) => el.scrollTop)
  expect(offset).toBeGreaterThan(0)
  await home.getByRole("button", { name: "New session" }).click()
  const editor = page.locator('[data-component="composer-editor"]')
  await expect(editor).toBeEditable()
  await editor.fill("Keep this draft")
  const trigger = page.locator('[data-slot="mobile-tabs-trigger"]')
  await trigger.click()
  const drawer = page.getByRole("dialog", { name: "Sessions", exact: true })
  await expect(drawer.getByText("Keep this draft", { exact: true })).toBeInViewport()
  const other = drawer.getByText(sessions[15].title, { exact: true })
  await other.scrollIntoViewIfNeeded()
  await other.click()
  await expectSessionTitle(page, sessions[15].title)
  await expect(drawer).toBeHidden()
  await expect(page.getByRole("textbox", { name: "Prompt", exact: true })).toBeEditable()
  await trigger.click()
  await expect(other).toBeInViewport()
  await page.keyboard.press("Escape")
  await expect(drawer).toBeHidden()
  await page.goBack()
  await expect(target).toBeInViewport()
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(offset)
  await expect(list.getByText("Keep this draft", { exact: true })).toBeAttached()
})

test("Group by Status lists a session waiting on you under Needs you first", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavStatus",
    sessions: [
      { ...a, created: Date.UTC(2026, 0, 2) },
      { ...b, created: Date.UTC(2026, 0, 1) },
    ],
    sessionPermissions: {
      [b.id]: [{ id: "permission-nav-b", sessionID: b.id, action: "shell", resources: ["ls"], metadata: {}, save: [] }],
    },
    seed: {
      settings: {
        appearance: { tabLayout: "vertical" },
        navigation: { enabled: true, seeded: true, mode: "sessions", groupBy: "status" },
      },
    },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  const sections = list.locator("[data-section]")
  const attention = list.locator('[data-section="status:attention"]')
  await expect(attention.getByText("Needs you", { exact: true })).toBeVisible()
  await expect(attention.locator('[data-slot="navigation-row"]')).toHaveCount(1)
  await expect(attention.getByText(b.title, { exact: true })).toBeVisible()
  await expect(sections.first()).toHaveAttribute("data-section", "status:attention")
  await expect(list.locator('[data-section="status:recent"]').getByText(a.title, { exact: true })).toBeVisible()
})

test("Detailed rows show the branch of a folder whose sessions were never opened", async ({ page }) => {
  const other = { id: "ses_nav_other", title: "Nav other folder", directory: "C:/OpenCode/NavOther" }

  await mockWorkspace(page, {
    name: "NavBranches",
    sessions: [
      { ...a, created: Date.UTC(2026, 0, 2) },
      { ...other, created: Date.UTC(2026, 0, 1) },
    ],
    vcs: (directory) =>
      directory.endsWith("NavOther")
        ? { current: "other-branch", default: "main" }
        : { current: "main", default: "main" },
    seed: { settings: { navigation: { rowDetails: "detailed" } } },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const row = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]', { hasText: other.title })
  await expect(row.getByText("other-branch", { exact: true })).toBeVisible()
})

test("Group by Server with one server shows a flat list without losing the preference", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavOneServer",
    sessions: dated,
    seed: { settings: { navigation: { groupBy: "server" } } },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  await expect(list.locator('[data-slot="navigation-row"]')).toHaveCount(3)
  await expect(list.locator('[data-section^="server:"]')).toHaveCount(0)
  await expect(list.locator('[data-slot="navigation-section-header"]')).toHaveCount(0)

  const settings = await openSettings(page, "Preferences")
  await expect(settings.locator('[data-action="settings-navigation-group-by"]')).toContainText("Server")
})

test("archiving from the row action selects the next row and lists the session under Archived", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavArchive",
    sessions: dated,
    seed: { settings: { navigation: { rowActions: ["archive"], archived: true } } },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  const row = (title: string) => list.locator('[data-slot="navigation-row"]').filter({ hasText: title })
  await expect(row(a.title)).toHaveAttribute("data-selected", "")

  await row(a.title).hover()
  await row(a.title).getByRole("button", { name: "Archive", exact: true }).click()
  await expectSessionTitle(page, b.title)
  await expect(row(b.title)).toHaveAttribute("data-selected", "")
  const archived = list.locator('[data-section="archived"]')
  await expect(archived.getByText(a.title, { exact: true })).toBeVisible()
  await expect(row(a.title)).toHaveAttribute("data-archived", "")
  await expect(page.getByRole("status").filter({ hasText: a.title })).toHaveText(`Archived ${a.title}.`)
})

test("Hide until reply removes the row and a reply brings it back unread", async ({ page }) => {
  const workspace = await mockWorkspace(page, {
    name: "NavHide",
    sessions: dated,
    seed: { settings: { navigation: { rowActions: ["hideUntilReply"] } } },
  })

  await page.goto(sessionHref(b.id))
  await expectSessionTitle(page, b.title)
  const list = page.locator('[data-component="navigation-list"]')
  const row = (title: string) => list.locator('[data-slot="navigation-row"]').filter({ hasText: title })
  await expect(row(b.title)).toHaveAttribute("data-selected", "")

  await row(b.title).hover()
  await row(b.title).getByRole("button", { name: "Hide until reply", exact: true }).click()
  await expect(row(b.title)).toHaveCount(0)
  await expectSessionTitle(page, c.title)
  await expect(row(c.title)).toHaveAttribute("data-selected", "")

  // The agent replies: the run ends after the hide, and the session reloads with its new idle time.
  const replied = Date.now() + 60_000
  const session = workspace.sessions.find((item) => item.id === b.id)

  if (!session) throw new Error("missing session")
  Object.assign(session, { time: { ...session.time, updated: replied, idle: replied } })
  await workspace.push([
    {
      id: "evt_nav_hide_reply",
      created: replied,
      type: "session.execution.succeeded",
      location: { directory: workspace.directory },
      durable: { aggregateID: b.id, seq: 1, version: 1 },
      data: { sessionID: b.id },
    } satisfies Extract<OpenCodeEvent, { type: "session.execution.succeeded" }>,
  ])
  await expect(row(b.title)).toHaveAttribute("data-status", "unread")
})

test("a Custom row layout from the layout editor persists across reload", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavLayout",
    sessions: dated,
    seed: { settings: { navigation: { rowDetails: "detailed" } } },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  const lines = list.locator('[data-slot="navigation-row"]').first().locator('[data-slot="navigation-row-lines"]')
  await expect(lines).toHaveAttribute("data-lines", "2")

  const settings = await openSettings(page, "Preferences")
  const details = settings.locator('[data-action="settings-navigation-row-details"]')
  const edit = settings.locator('[data-action="settings-navigation-edit-layout"]')
  const dialog = page.getByRole("dialog", { name: "Row layout" })
  const editor = dialog.locator('[data-component="navigation-layout-editor"]')
  await expect(edit).toHaveCount(0)

  // Cancelling the first Custom keeps Detailed.
  await details.click()
  await page.getByRole("option", { name: "Custom", exact: true }).click()
  await expect(editor).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(details).toHaveText(/Detailed/)
  await expect(edit).toHaveCount(0)

  await details.click()
  await page.getByRole("option", { name: "Custom", exact: true }).click()
  await expect(editor).toBeVisible()

  for (const item of ["Project name", "Branch", "Server"]) {
    await editor.getByRole("button", { name: `${item} options`, exact: true }).click()
    await page.getByRole("menuitem", { name: "Move to Hidden", exact: true }).click()
    await expect(editor.locator('[data-lane="hidden"]').getByText(item, { exact: true })).toBeVisible()
  }

  await expect(details).toHaveText(/Detailed/)
  await dialog.getByRole("button", { name: "Done", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(details).toHaveText(/Custom/)

  // Edit layout reopens the saved layout.
  await edit.click()
  await expect(editor.locator('[data-lane="hidden"]').getByText("Branch", { exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(lines).toHaveAttribute("data-lines", "1")

  await page.reload()
  await expectSessionTitle(page, a.title)
  await expect(list).toHaveAttribute("data-details", "detailed")
  await expect(lines).toHaveAttribute("data-lines", "1")
  const reopened = await openSettings(page, "Preferences")
  await expect(reopened.locator('[data-action="settings-navigation-row-details"]')).toHaveText(/Custom/)
})

test("startup migrates Recent pins only once", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavPins",
    sessions: dated,
    seed: {
      storage: { "opencode.global.dat:sidebar.recent": { pins: [`${SERVER}\0${c.id}`] } },
    },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  await expect(page.locator('[data-section="pinned"] [data-slot="navigation-row"]')).toHaveText([new RegExp(c.title)])
  const pinned = page.locator(`[data-section="pinned"] a[href="${sessionHref(c.id)}"]`)
  await pinned.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click()
  await expect(pinned).toHaveCount(0)
  await page.reload()
  await expectSessionTitle(page, a.title)
  await expect(pinned).toHaveCount(0)
})

test("Show is a time window: a stored count reads as Last 7 days, and All lists everything", async ({ page }) => {
  const day = 24 * 60 * 60 * 1000

  // Two days apart from now: 0, 2, 4 and 6 days old fall inside Last 7 days, 8, 10 and 12 don't.
  const sessions = Array.from({ length: 7 }, (_, index) => ({
    id: `ses_nav_show_${index}`,
    title: `Nav show ${index}`,
    created: Date.now() - index * 2 * day,
  }))

  await mockWorkspace(page, {
    name: "NavShow",
    sessions,
    seed: {
      settings: {
        appearance: { tabLayout: "vertical" },
        navigation: { enabled: true, seeded: true, mode: "sessions", groupBy: "project", show: "5" },
      },
    },
  })
  await page.goto(sessionHref(sessions[0].id))
  await expectSessionTitle(page, sessions[0].title)
  const rows = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]')
  await expect(rows).toHaveCount(4)

  const settings = await openSettings(page, "Preferences")
  await expect(settings.locator('[data-action="settings-navigation-show"]')).toHaveText(/Last 7 days/)
  await settings.locator('[data-action="settings-navigation-show"]').click()
  await page.getByRole("option", { name: "All", exact: true }).click()
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(rows).toHaveCount(7)
})

test("Sessions search lives on All sessions, which opens Home with its search field focused", async ({ page }) => {
  // Archived matches arrive from the server, after Home renders its local matches.
  const archived = Array.from({ length: 30 }, (_, index) => ({
    id: `ses_nav_archived_${index}`,
    title: `Archived match ${index}`,
    time: { created: index + 1, updated: index + 1, archived: index + 2 },
  }))
  await mockWorkspace(page, {
    name: "NavHomeSearch",
    sessions: [...dated, ...archived],
    seed: { settings: { navigation: { archived: true } }, tabs: [a.id, b.id] },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  await expect(list.locator('[data-action="navigation-search"]')).toHaveCount(0)

  await page.locator('[data-action="vertical-tabs-home"]').filter({ hasText: "All sessions" }).click()
  const search = page.locator('[data-slot="home-session-search-field"] input')
  await expect(search).toBeFocused()
  // Home picks the project from the search field instead of its project column.
  await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeVisible()
  await expect(page.locator('[data-component="home-project-row"]')).toHaveCount(0)

  await search.fill(b.title)
  const rows = page.locator('[data-component="home-session-row"]')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText(b.title)
  await search.press("Enter")
  await expectSessionTitle(page, b.title)
  await page.goBack()
  await expect(search).toHaveValue(b.title)
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText(b.title)

  await search.fill("Archived match")
  const match = rows.filter({ hasText: "Archived match 10" })
  await match.scrollIntoViewIfNeeded()
  await expect(match).toBeInViewport()
  await match.click()
  await expectSessionTitle(page, "Archived match 10")
  await page.goBack()
  await expect(search).toHaveValue("Archived match")
  await expect(match).toBeInViewport()
})

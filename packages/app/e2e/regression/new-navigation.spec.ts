import { expect, test, type Page } from "@playwright/test"
import type { OpenCodeEvent } from "@opencode/client/promise"
import { SERVER, sessionHref, tabKey } from "../utils/app"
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

const sessionsMode = (
  navigation: { rowActions?: string[]; archived?: boolean; rowDetails?: string; groupBy?: string } = {},
) => ({
  settings: {
    navigation: { mode: "sessions", show: "all", ...navigation },
  },
})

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
  await expect(list.getByRole("button", { name: "List options", exact: true })).toBeVisible()
  const settings = await openSettings(page, "Experimental")
  await expect(settings.getByText("Organize vertical sidebar", { exact: true })).toHaveCount(0)
  await expect(settings.getByRole("switch", { name: "New navigation", exact: true })).toHaveCount(0)
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  await page.reload()
  await expect(list.locator('[data-section^="project:"]').getByText(b.title, { exact: true })).toBeVisible()
})

test("navigation defaults to top tabs and is available in Preferences", async ({ page }) => {
  await mockWorkspace(page, { name: "NavTop", sessions: [a, b] })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const titlebar = page.locator('[data-slot="titlebar-v2"]')
  await expect(titlebar.locator("[data-titlebar-tab-title]")).toHaveText([a.title, b.title])

  const tabs = titlebar.locator('[data-component="navigation-tabs"][data-position="top"]')
  await expect(tabs).toBeVisible()
  await expect(tabs.locator("[data-titlebar-tab-title]")).toHaveText([a.title, b.title])
  await expect(page.locator('[data-component="navigation-list"]')).toHaveCount(0)

  const settings = await openSettings(page, "Preferences")
  const mode = settings.locator('[data-action="settings-navigation-mode"]')
  await expect(mode.getByRole("radio", { name: "Tabs", exact: true })).toBeChecked()
  await expect(settings.locator('[data-action="settings-navigation-show"]')).toHaveCount(0)
  await expect(settings.locator('[data-action="settings-navigation-tab-position"]')).toHaveText(/Top/)
})

test("switching to Tabs restores prior tabs and the current session, not every visit from Home or Sessions", async ({
  page,
}) => {
  await mockWorkspace(page, { name: "NavSwitch", sessions: dated, seed: { ...sessionsMode(), tabs: [a.id] } })
  await page.goto("/")
  const search = page.locator('[data-slot="home-session-search-field"] input')
  await search.fill(b.title)
  await expect(page.locator('[data-component="home-session-row"]')).toHaveText([new RegExp(b.title)])
  await search.press("Enter")
  await expectSessionTitle(page, b.title)
  // Home must return to B even though only A has a tab.
  const home = page.locator('[data-action="vertical-tabs-home"]')
  await home.click()
  await expect(search).toBeEditable()
  await home.click()
  await expectSessionTitle(page, b.title)
  await page.locator('[data-slot="navigation-row"]').filter({ hasText: c.title }).click()
  await expectSessionTitle(page, c.title)
  const settings = await openSettings(page, "Preferences")
  const mode = settings.locator('[data-action="settings-navigation-mode"]')
  await mode.getByText("Tabs", { exact: true }).click()
  await expect(mode.getByRole("radio", { name: "Tabs", exact: true })).toBeChecked()
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  await expectSessionTitle(page, c.title)
  await expect(page.locator('[data-component="navigation-tabs"] [data-titlebar-tab-title]')).toHaveText([
    a.title,
    c.title,
  ])
})

test("selects sidebar rows with shift and cmd/ctrl, acts on them in bulk and clears on Escape", async ({ page }) => {
  const d = { id: "ses_nav_d", title: "Nav D session" }
  await mockWorkspace(page, {
    name: "NavSelection",
    sessions: [a, b, c, d],
    flags: { sidebar_multi_select: true },
    seed: { settings: { navigation: { mode: "tabs", tabPosition: "side" } } },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const tabs = page.locator('[data-component="navigation-tabs"]')
  const row = (title: string) => tabs.locator("[data-sidebar-select-key]", { hasText: title })
  const selected = tabs.locator('[data-selected="true"] [data-titlebar-tab-title]')
  const bar = page.locator('[data-slot="sidebar-selection-bar"]')

  await expect(row(a.title)).toHaveAttribute("data-active", "true")
  await row(c.title).click({ modifiers: ["Shift"] })
  await expect(selected).toHaveText([a.title, b.title, c.title])
  await row(b.title).click({ modifiers: ["ControlOrMeta"] })
  await expect(selected).toHaveText([a.title, c.title])
  await expect(bar).toHaveAccessibleName("2 selected")
  await bar.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitem", { name: "Close 2 tabs" }).click()
  await expect(tabs.locator("[data-titlebar-tab-title]")).toHaveText([b.title, d.title])
  await expect(bar).toHaveCount(0)

  await row(b.title).click({ modifiers: ["ControlOrMeta"] })
  await row(d.title).click({ modifiers: ["ControlOrMeta"] })
  await expect(selected).toHaveText([b.title, d.title])
  await page.keyboard.press("Escape")
  await expect(selected).toHaveCount(0)
  await expect(bar).toHaveCount(0)
})

test("tab shortcuts work in top tabs while a session is pinned", async ({ page }) => {
  await mockWorkspace(page, { name: "NavPinned", sessions: [a, b, c], seed: { tabs: [a.id, b.id, c.id] } })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const tabs = page.locator('[data-slot="titlebar-v2"] [data-component="navigation-tabs"][data-position="top"]')
  await tabs.locator(`a[href="${sessionHref(c.id)}"]`).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  await expect(page.getByRole("menuitem", { name: "Pin", exact: true })).toBeHidden()
  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()

  // Pinned sessions are numbered first.
  await page.keyboard.press("ControlOrMeta+3")
  await expectSessionTitle(page, b.title)
  await page.keyboard.press("ControlOrMeta+1")
  await expectSessionTitle(page, c.title)
  await page.keyboard.press("ControlOrMeta+Alt+ArrowRight")
  await expectSessionTitle(page, a.title)
})

test("the mobile Sessions drawer opens a session that is not an open tab and closes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await mockWorkspace(page, {
    name: "NavMobile",
    sessions: dated,
    seed: { ...sessionsMode(), tabs: [a.id] },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  await page.locator('[data-slot="mobile-tabs-trigger"]').click()

  const drawer = page.locator('[data-slot="mobile-tabs-drawer"]')
  const list = drawer.locator('[data-component="navigation-list"]')
  const target = list.locator('[data-slot="navigation-row"]').filter({ hasText: b.title })
  await expect(target).toBeVisible()
  await target.click()
  await expectSessionTitle(page, b.title)
  await expect(drawer).toBeHidden()
  await expect(page.locator('[data-slot="mobile-tab-title"]')).toHaveText(b.title)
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
    seed: sessionsMode({ rowDetails: "detailed" }),
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const row = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]', { hasText: other.title })
  await expect(row.getByText("other-branch", { exact: true })).toBeVisible()
})

test("Group by Server with one server shows a flat list and drops Server from Group by", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavOneServer",
    sessions: dated,
    seed: sessionsMode({ groupBy: "server" }),
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const list = page.locator('[data-component="navigation-list"]')
  await expect(list.locator('[data-slot="navigation-row"]')).toHaveCount(3)
  await expect(list.locator('[data-section^="server:"]')).toHaveCount(0)
  await expect(list.locator('[data-slot="navigation-section-header"]')).toHaveCount(0)

  await list.locator('[data-action="navigation-view"]').click()
  const groupBy = page.locator('[data-action="navigation-view-groupBy"]')
  await expect(groupBy).toContainText("Don't group")
  await groupBy.click()
  await expect(page.getByRole("menuitemradio", { name: "Project", exact: true })).toBeVisible()
  await expect(page.getByRole("menuitemradio", { name: "Server", exact: true })).toHaveCount(0)
})

test("archiving from the row action selects the next row and lists the session under Archived", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavArchive",
    sessions: dated,
    seed: sessionsMode({ rowActions: ["archive"], archived: true }),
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
  await expect(page.locator('[data-slot="navigation-announcer"]')).toHaveText(`Archived ${a.title}.`)
})

test("Hide until reply removes the row and a reply brings it back unread", async ({ page }) => {
  const workspace = await mockWorkspace(page, {
    name: "NavHide",
    sessions: dated,
    seed: sessionsMode({ rowActions: ["hideUntilReply"] }),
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
  await mockWorkspace(page, { name: "NavLayout", sessions: dated, seed: sessionsMode({ rowDetails: "detailed" }) })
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

test("startup migrates Recent pins only once and shares them between layouts", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavPins",
    sessions: dated,
    seed: {
      ...sessionsMode(),
      storage: { "opencode.global.dat:sidebar.recent": { pins: [`${SERVER}\0${c.id}`] } },
    },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  await expect(page.locator('[data-section="pinned"] [data-slot="navigation-row"]')).toHaveText([new RegExp(c.title)])
  const settings = await openSettings(page, "Preferences")
  const mode = settings.locator('[data-action="settings-navigation-mode"]')
  await mode.getByText("Tabs", { exact: true }).click()
  await expect(mode.getByRole("radio", { name: "Tabs", exact: true })).toBeChecked()
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  const pinned = page.locator(`[data-pinned-slot] a[href="${sessionHref(c.id)}"]`)
  await pinned.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click()
  await expect(pinned).toHaveCount(0)
  await page.reload()
  await expectSessionTitle(page, a.title)
  await expect(page.locator('[data-component="navigation-tabs"] [data-titlebar-tab-title]')).toHaveText([
    a.title,
    b.title,
    c.title,
  ])
  await expect(pinned).toHaveCount(0)
})

test("startup moves an old manual tab group into a Manual group", async ({ page }) => {
  await mockWorkspace(page, {
    name: "NavMigrate",
    sessions: dated,
    seed: {
      settings: { appearance: { tabLayout: "vertical" } },
      storage: {
        "opencode.window.browser.dat:tabs.groups": {
          mode: "none",
          collapsed: {},
          overrides: {},
          manualGroups: [{ id: "grp_nav_old", name: "Old group", color: "blue" }],
          manualAssignments: { [tabKey(a.id)]: "grp_nav_old", [tabKey(c.id)]: "grp_nav_old" },
        },
      },
    },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)

  // The plain vertical sidebar seeds side tabs, which always group by hand.
  const tabs = page.locator('[data-component="navigation-tabs"]')
  const titles = tabs.locator("[data-titlebar-tab-title]")
  await expect(tabs.locator('[data-slot="tab-group-name"]')).toHaveText(["Old group"])
  await expect(titles.filter({ hasText: c.title })).toBeVisible()
  // Collapsing the group hides C, which moved into it, and leaves B, which did not.
  await tabs.locator('[data-group-key="group:grp_nav_old"] button[aria-expanded="true"]').click()
  await expect(titles.filter({ hasText: c.title })).toHaveCount(0)
  await expect(titles.filter({ hasText: b.title })).toBeVisible()

  // The migrated store is the one the tabs write: reloading keeps it.
  await page.reload()
  await expectSessionTitle(page, a.title)
  await expect(tabs.locator('[data-slot="tab-group-name"]')).toHaveText(["Old group"])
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
    seed: { ...sessionsMode({ archived: true }), tabs: [a.id, b.id] },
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

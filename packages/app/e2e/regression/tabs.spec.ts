import { expect, test, type Locator, type Page } from "@playwright/test"
import type { OpenCodeEvent, SessionMessageInfo } from "@opencode/client/promise"
import {
  NO_PROVIDER,
  REMOTE_SERVER,
  SERVER,
  T0,
  expectPath,
  holdRoute,
  pageMessagesFrom,
  project,
  seed,
  session,
  sessionHref,
} from "../utils/app"
import { openFileLauncher, reviewTabs } from "../utils/side-panel"
import { mockServers } from "../utils/mock-server"
import { fixture, mockStressTimeline } from "../utils/session-fixture"
import { fileNode, mockWorkspace, openSession } from "../utils/workspace"
import { expectSessionTitle } from "../utils/waits"

const a = { id: "ses_tab_a", title: "Tab A session" }

const b = { id: "ses_tab_b", title: "Tab B session" }

const c = { id: "ses_tab_c", title: "Tab C session" }

test.use({ serviceWorkers: "block" })

test("the browser title names the open session and resets after leaving it", async ({ page }) => {
  await mockWorkspace(page, { name: "Tabs", sessions: [a, b] })
  await page.goto(sessionHref(a.id))
  await expect(page).toHaveTitle(`${a.title} · OpenCode`)

  const rowB = page
    .locator('[data-component="navigation-list"] [data-slot="navigation-row"]')
    .filter({ hasText: b.title })
  await rowB.click()
  await expectPath(page, sessionHref(b.id))
  await expect(page).toHaveTitle(`${b.title} · OpenCode`)

  await page.getByRole("button", { name: "All sessions", exact: true }).click()
  await expectPath(page, "/")
  await expect(page).toHaveTitle("OpenCode")
})

test("browser and in-app back skip session switches and forward restores the latest session", async ({ page }) => {
  await mockWorkspace(page, { name: "HistoryTabs", sessions: [a, b] })
  await page.goto("/")

  const homeA = page.locator(`[data-component="home-session-row-container"][data-session-id="${a.id}"]`)
  await expect(homeA).toContainText(a.title)
  await homeA.locator('[data-component="home-session-row"]').click()
  await expectPath(page, sessionHref(a.id))
  await expectSessionTitle(page, a.title)

  await page
    .locator('[data-component="navigation-list"] [data-slot="navigation-row"]')
    .filter({ hasText: b.title })
    .click()
  await expectPath(page, sessionHref(b.id))
  await expectSessionTitle(page, b.title)

  await page.goBack()
  await expectPath(page, "/")
  await expect(homeA).toContainText(a.title)

  await page.goForward()
  await expectPath(page, sessionHref(b.id))
  await expectSessionTitle(page, b.title)

  await page.keyboard.press("ControlOrMeta+[")
  await expectPath(page, "/")
  await expect(homeA).toContainText(a.title)
})

test("a session can be renamed again while its previous rename is still saving", async ({ page }) => {
  await mockWorkspace(page, { name: "Rename", sessions: [a, b] })
  await page.goto(sessionHref(a.id))
  const title = page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(a.id)}"]) [data-slot="tab-title"]`)
  const editor = page.locator('[data-slot="tab-title"][contenteditable="plaintext-only"]')
  await expect(title).toHaveText(a.title)
  const save = await holdRoute(page, (url) => url.pathname === `/api/session/${a.id}`, { method: "PATCH" })

  await title.dblclick()
  await expect(editor).toBeFocused()
  await editor.fill("First name")
  await editor.press("Enter")
  expect((await save.arrived).postDataJSON()).toEqual({ title: "First name" })
  await expect(editor).toHaveCount(0)

  await title.dblclick()
  await expect(editor).toBeFocused()
  await editor.fill("Second name")
  await editor.press("Enter")
  await expect(title).toHaveText("Second name")

  await title.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
  await expect(editor).toBeFocused()
  await editor.fill("Third name")
  await editor.press("Enter")
  await expect(title).toHaveText("Third name")

  save.release()
  await expect
    .poll(() => save.requests.map((request) => request.postDataJSON()))
    .toEqual([{ title: "First name" }, { title: "Second name" }, { title: "Third name" }])
  await expect(title).toHaveText("Third name")
})

test("a session whose overlapping renames both fail shows its saved title again", async ({ page }) => {
  await mockWorkspace(page, { name: "Tabs", sessions: [a, b] })
  await page.goto(sessionHref(a.id))
  const title = page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(a.id)}"]) [data-slot="tab-title"]`)
  const editor = page.locator('[data-slot="tab-title"][contenteditable="plaintext-only"]')
  await expect(title).toHaveText(a.title)
  const released = Promise.withResolvers<void>()
  const saves: string[] = []
  await page.route(new RegExp(`/api/session/${a.id}(\\?|$)`), async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    saves.push(route.request().postDataJSON().title)
    await released.promise
    await route.fulfill({ status: 500, json: { message: "Rename failed" } })
  })

  for (const name of ["First name", "Second name"]) {
    await title.dblclick()
    await expect(editor).toBeFocused()
    await editor.fill(name)
    await editor.press("Enter")
    await expect(title).toHaveText(name)
  }

  await expect.poll(() => saves).toEqual(["First name", "Second name"])
  released.resolve()
  // The rollback restores the title the server holds, never the first rename that was never saved.
  await expect(title).toHaveText(a.title)
  await expect(page.locator('[data-testid^="toast-v2-"]').filter({ hasText: "Request failed" })).toHaveCount(1)
})

test("a Sessions row deletes its session after confirmation", async ({ page }) => {
  await mockWorkspace(page, { name: "Delete", sessions: [a, b] })
  await page.goto(sessionHref(a.id))
  const title = page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(a.id)}"]) [data-slot="tab-title"]`)

  const remove = page.waitForRequest(
    (request) => request.method() === "DELETE" && request.url().endsWith(`/api/session/${a.id}`),
  )

  await expect(title).toHaveText(a.title)

  await title.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()

  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(title).toHaveText(a.title)

  await title.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()
  await dialog.getByRole("button", { name: "Delete session", exact: true }).click()
  await remove
  await expect(title).toHaveCount(0)
  await expectPath(page, sessionHref(b.id))
})

test("keyboard navigation and numbered shortcuts follow visible sessions and skip unresolved background opens", async ({
  page,
}) => {
  await mockWorkspace(page, { name: "Tabs", sessions: [a, c], seed: { tabs: [a.id, "ses_tab_unresolved", c.id] } })
  await page.route(
    (url) => url.pathname === "/api/session/ses_tab_unresolved",
    () => new Promise(() => {}),
  )
  await page.goto(sessionHref(a.id))
  await expect(page.locator("[data-titlebar-tab-slot]:visible")).toHaveCount(2)
  await expect(page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(c.id)}"])`)).toBeVisible()

  await page.keyboard.press("Control+Alt+ArrowRight")

  await expectPath(page, sessionHref(c.id))

  await page.keyboard.press("ControlOrMeta+1")
  await expectPath(page, sessionHref(a.id))
  await page.keyboard.press("ControlOrMeta+2")
  await expectPath(page, sessionHref(c.id))
})

test("⌘⇧S archives the open session and moves to the next session", async ({ page }) => {
  await mockWorkspace(page, { name: "ArchiveShortcut", sessions: [a, b], seed: { tabs: [a.id, b.id] } })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)

  const archive = page.waitForRequest(
    (request) => request.method() === "PATCH" && new URL(request.url()).pathname === `/api/session/${a.id}`,
  )

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  expect((await archive).postDataJSON()).toMatchObject({ archived: true })

  await expectPath(page, sessionHref(b.id))
  await expect(page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(a.id)}"])`)).toHaveCount(0)
  await expect(page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(b.id)}"])`)).toBeVisible()
})

test("⌘⇧S toggles archive on the open session, and Unarchive session has its own command", async ({ page }) => {
  const archived = { ...a, time: { created: Date.now(), archived: Date.now() } }

  const workspace = await mockWorkspace(page, {
    name: "UnarchiveShortcut",
    sessions: [archived, b],
    seed: { tabs: [a.id, b.id] },
  })

  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)

  const update = () =>
    page.waitForRequest(
      (request) => request.method() === "PATCH" && new URL(request.url()).pathname === `/api/session/${a.id}`,
    )

  // The mock doesn't announce updates, so send the server's event once the request lands.
  const unarchived = () =>
    workspace.push([
      {
        id: "evt_unarchived",
        type: "session.unarchived",
        created: Date.now(),
        location: { directory: workspace.directory },
        durable: { aggregateID: a.id, seq: 1, version: 1 },
        data: { sessionID: a.id },
      } satisfies Extract<OpenCodeEvent, { type: "session.unarchived" }>,
    ])

  const prompt = page.getByRole("textbox", { name: "Prompt", exact: true })

  // ⌘⇧S on an archived session unarchives it and keeps it open.
  const shortcut = update()
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  expect((await shortcut).postDataJSON()).toMatchObject({ archived: false })
  await expectPath(page, sessionHref(a.id))
  unarchived()

  // Unarchived now, so the same shortcut archives it, and Unarchive session is no longer offered.
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+p")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("combobox").fill("archive session")
  await expect(dialog.getByRole("option", { name: /^Archive session/ })).toBeVisible()
  await expect(dialog.getByRole("option", { name: /^Unarchive session/ })).toHaveCount(0)
  await page.keyboard.press("Escape")

  const archive = update()
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  expect((await archive).postDataJSON()).toMatchObject({ archived: true })
  await expectPath(page, sessionHref(b.id))

  // From the palette on an archived session.
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+p")
  await dialog.getByRole("combobox").fill("unarchive session")
  const command = update()
  await dialog.getByRole("option", { name: /^Unarchive session/ }).click()
  expect((await command).postDataJSON()).toMatchObject({ archived: false })
  await expectPath(page, sessionHref(a.id))
})

test("option arrows move to the previous or next session, and with shift to the next unread one", async ({ page }) => {
  await mockWorkspace(page, {
    name: "Tabs",
    sessions: [a, b, c].map((item, index) => ({ ...item, created: T0 - index })),
    sessionPermissions: {
      [c.id]: [
        { id: "permission-tab-c", sessionID: c.id, action: "shell", resources: ["git status"], metadata: {}, save: [] },
      ],
    },
  })
  await page.goto(sessionHref(a.id))
  await page.mouse.move(0, 0)
  await expect(
    page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(c.id)}"]) [data-mark="attention"]`),
  ).toBeVisible()

  await page.keyboard.press("Alt+ArrowDown")
  await expectPath(page, sessionHref(b.id))

  await page.keyboard.press("Alt+ArrowUp")
  await expectPath(page, sessionHref(a.id))

  await page.keyboard.press("Shift+Alt+ArrowDown")
  await expectPath(page, sessionHref(c.id))
})

const clickTab = (_: Page, tab: Locator) => tab.click()

const press = (key: string) => (page: Page) => page.keyboard.press(key)

for (const row of [
  { navigation: "vertical", toB: clickTab, toA: press("Control+Alt+ArrowLeft"), backToB: clickTab },
  {
    navigation: "keyboard",
    toB: press("Control+Alt+ArrowRight"),
    toA: press("Control+Alt+ArrowLeft"),
    backToB: clickTab,
  },
  {
    navigation: "numbered",
    // Pressed in a titlebar control, which stays mounted and keeps focus while the destination composer mounts.
    toB: async (page: Page) => {
      const home = page.getByRole("button", { name: "All sessions", exact: true })
      await home.focus()
      await expect(home).toBeFocused()
      await page.keyboard.press("ControlOrMeta+2")
    },
    toA: press("ControlOrMeta+1"),
    backToB: press("ControlOrMeta+2"),
  },
]) {
  test(`switching sessions restores the caret and pastes into the destination draft (${row.navigation})`, async ({
    page,
    context,
  }) => {
    const strip = page.locator('[data-component="navigation-list"]')

    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    await openSession(page, {
      name: "TabFocus",
      sessions: [
        { ...a, created: T0 },
        { ...b, created: T0 - 1 },
      ],
    })
    const editor = page.locator('[data-component="composer-editor"]')
    const tabB = strip.locator(`[data-titlebar-tab-link][href="${sessionHref(b.id)}"]`)
    await editor.fill("Draft A")

    await row.toB(page, tabB)
    await expectPath(page, sessionHref(b.id))
    await expect(editor).toBeFocused()
    await page.evaluate(() => navigator.clipboard.writeText("Draft B"))
    await page.keyboard.press("ControlOrMeta+V")
    await expect(editor).toHaveText("Draft B")

    await row.toA(page)
    await expectPath(page, sessionHref(a.id))
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText("Draft A")
    await page.evaluate(() => navigator.clipboard.writeText(" appended"))
    await page.keyboard.press("ControlOrMeta+V")
    await expect(editor).toHaveText("Draft A appended")

    await row.backToB(page, tabB)
    await expectPath(page, sessionHref(b.id))
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText("Draft B")
  })
}

test("an unread session whose run failed shows the failed dot", async ({ page }) => {
  const time = { created: T0, updated: T0, idle: T0 + 1 }

  await mockWorkspace(page, {
    name: "FailedTabs",
    sessions: [a, { ...b, outcome: "failed", time }, { ...c, outcome: "succeeded", time }],
  })
  await page.goto(sessionHref(a.id))
  const tab = (id: string) => page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(id)}"])`)

  await expect(tab(b.id).locator('[data-mark="failed"]')).toBeVisible()
  await expect(tab(b.id).locator('[data-mark="unread"]')).toBeHidden()
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeVisible()
  await expect(tab(c.id).locator('[data-mark="failed"]')).toBeHidden()

  await tab(c.id).locator("[data-titlebar-tab-link]").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Mark as read", exact: true }).click()
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeHidden()
  await tab(c.id).locator("[data-titlebar-tab-link]").click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: /^Close tab/ })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click()
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeVisible()
  await tab(c.id).locator("[data-titlebar-tab-link]").click()
  await expectPath(page, sessionHref(c.id))
  await expectSessionTitle(page, c.title)
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeHidden()
  await tab(c.id).locator("[data-titlebar-tab-link]").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click()
  await page.mouse.move(0, 0)
  await page.getByRole("textbox", { name: "Prompt", exact: true }).focus()
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeVisible()
  await expect(tab(c.id).locator('[data-slot="tab-status"]')).toHaveCSS("opacity", "1")
  await tab(a.id).locator("[data-titlebar-tab-link]").click()
  await expectPath(page, sessionHref(a.id))
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeVisible()
  await tab(c.id).locator("[data-titlebar-tab-link]").click()
  await expectPath(page, sessionHref(c.id))
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeHidden()
  await tab(a.id).locator("[data-titlebar-tab-link]").click()
  await expectPath(page, sessionHref(a.id))
  await expect(tab(c.id).locator('[data-mark="unread"]')).toBeHidden()
})

test("the Sessions menu copies the session ID, title and project ID", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])

  const workspace = await mockWorkspace(page, { name: "CopyTabs", sessions: [a, b] })

  await page.goto(sessionHref(a.id))

  const link = page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(b.id)}"]) [data-titlebar-tab-link]`)

  const copy = async (item: string) => {
    await link.click({ button: "right" })
    await page.getByRole("menuitem", { name: "Copy", exact: true }).hover()
    await page.getByRole("menuitem", { name: item, exact: true }).click()
    await expect(page.getByRole("menu")).toHaveCount(0)
  }

  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())

  await copy("Session ID")
  await expect.poll(clipboard).toBe(b.id)
  await copy("Session title")
  await expect.poll(clipboard).toBe(b.title)
  await copy("Project ID")
  await expect.poll(clipboard).toBe(workspace.projectID)
})

test("Sessions and Pinned rows show status dots and shortcuts", async ({ page }) => {
  const d = { id: "ses_tab_d", title: "Tab D session" }
  // Recent lists only the last 7 days.
  const t = Date.now() - 60_000

  await mockWorkspace(page, {
    name: "RecentUnread",
    sessions: [
      { ...a, time: { created: t + 3, updated: t + 3 } },
      { ...b, outcome: "failed", time: { created: t + 1, updated: t + 1, idle: t + 1 } },
      { ...c, outcome: "succeeded", time: { created: t + 2, updated: t + 2, idle: t + 2 } },
      { ...d, time: { created: t, updated: t } },
    ],
    sessionStatus: { [d.id]: { type: "running" } },
    sessionPermissions: {
      [d.id]: [
        { id: "permission-recent-d", sessionID: d.id, action: "shell", resources: ["ls"], metadata: {}, save: [] },
      ],
    },
    seed: {
      settings: { navigation: { show: "all", groupBy: "none" } },
    },
  })
  await page.goto(sessionHref(a.id))
  const sidebar = page.locator('[data-component="navigation-list"]')
  const row = (id: string) => sidebar.locator(`[data-slot="navigation-row"]:has(a[href="${sessionHref(id)}"])`)
  const link = (id: string) => row(id).locator(`a[href="${sessionHref(id)}"]`)

  await expect(link(a.id)).toHaveAttribute("aria-current", "page")
  await expect(row(c.id).locator('[data-mark="unread"]')).toBeVisible()
  await expect(row(c.id).locator('[data-mark="failed"]')).toBeHidden()
  // A permission asked before the window connected marks the running session.
  await expect(row(d.id).locator('[data-mark="attention"]')).toBeVisible()

  await link(b.id).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  const pinned = sidebar.locator('[data-section="pinned"]')
  await expect(pinned.locator(`a[href="${sessionHref(b.id)}"]`)).toHaveCount(1)
  await expect(row(b.id).locator('[data-mark="failed"]')).toBeVisible()
  await expect(row(b.id).locator('[data-mark="unread"]')).toBeHidden()

  // The next-unread shortcut follows visible rows. Reading the finished session clears its dot.
  const viewed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/session/${c.id}/view` && response.ok(),
  )
  await page.keyboard.press("Shift+Alt+ArrowDown")
  await expect(link(c.id)).toHaveAttribute("aria-current", "page")
  await viewed
  await expect(row(c.id).locator('[data-mark="unread"]')).toBeHidden()
  await link(a.id).click()
  await expect(link(a.id)).toHaveAttribute("aria-current", "page")
  await expect(row(c.id).locator('[data-mark="unread"]')).toBeHidden()
  await expect(row(b.id).locator('[data-mark="failed"]')).toBeVisible()
})

test("an unfocused window preserves a restored manual unread reminder", async ({ page }) => {
  // Playwright emulates focus for each page, so model a background window explicitly.
  await page.addInitScript(() => {
    document.hasFocus = () => false
  })
  await mockWorkspace(page, {
    name: "BackgroundUnread",
    sessions: [a, { ...c, time: { created: T0, updated: T0, idle: T0, viewed: T0 } }],
    seed: { storage: { "opencode.global.dat:notification.manual-unread": { sessions: [c.id] } } },
  })
  await page.goto(sessionHref(c.id))
  await expectSessionTitle(page, c.title)
  const tab = page
    .locator('[data-component="navigation-list"] [data-slot="navigation-row"]')
    .filter({ hasText: c.title })

  await expect(tab.locator('[data-mark="unread"]')).toBeVisible()
  await page.evaluate(() => {
    document.hasFocus = Document.prototype.hasFocus.bind(document)
    window.dispatchEvent(new Event("focus"))
  })
  await expect(tab.locator('[data-mark="unread"]')).toBeHidden()
})

test("Sessions sidebar resizes, scrolls, shows shortcut hints, and navigates", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 })
  const sessions = Array.from({ length: 24 }, (_, index) => ({
    id: `ses_sidebar_scroll_${index}`,
    title: `Sidebar scroll ${index}`,
    created: Date.now() - index * 60_000,
  }))
  await mockWorkspace(page, {
    name: "Tabs",
    sessions,
    seed: {
      settings: {
        navigation: { show: "all" },
        keybinds: { "home.toggle": "ctrl+alt+h", "tab.new": "ctrl+shift+n" },
      },
    },
  })
  await page.goto(sessionHref(sessions[0].id))

  const sidebar = page.locator('[data-slot="vertical-tabs-sidebar"]')
  const list = sidebar.locator('[data-component="navigation-list"]')
  const target = list.locator('[data-slot="navigation-row"]').filter({ hasText: sessions[23].title })
  await expect(list.locator('[data-slot="navigation-row"]')).toHaveCount(24)
  await expect(sidebar).toHaveCSS("width", "240px")
  await expect(page.locator('[data-slot="titlebar-tabs"]')).toHaveCount(0)

  const handle = sidebar.locator('[data-component="resize-handle"]')

  const resize = async (offset: number, width: string) => {
    const box = await handle.boundingBox()

    if (!box) throw new Error("vertical tab resize handle has no bounding box")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + offset, box.y + box.height / 2)
    await page.mouse.up()
    await expect(sidebar).toHaveCSS("width", width)
  }

  await resize(-44, "196px")
  await resize(-40, "156px")

  await expect(sidebar.getByRole("button", { name: "All sessions", exact: true })).toBeVisible()
  const newSession = sidebar
    .getByRole("button", { name: "New session", exact: true })
    .getByText("New session", { exact: true })
  await expect(newSession).toBeVisible()
  await expect
    .poll(() => newSession.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(1)

  await resize(-200, "136px")
  await expect(sidebar.getByRole("button", { name: "All sessions", exact: true })).toBeVisible()
  await resize(800, "640px")
  await resize(-380, "260px")

  const scroll = list.locator('[data-slot="navigation-scroll"]')
  await expect.poll(() => scroll.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await scroll.evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await expect(target).toBeInViewport({ ratio: 1 })

  await page.locator("html").evaluate((element) => element.setAttribute("dir", "rtl"))
  const home = sidebar.locator('[data-action="vertical-tabs-home"]')

  const hint = home.locator('div[aria-hidden="true"]')
  await expect(hint.locator('[data-slot="keybind-v2-label"]')).toHaveText(["Ctrl", "Alt", "H"])
  await expect(hint.locator('[data-component="keybind-v2"]')).toHaveCSS("direction", "ltr")
  await expect(hint).toBeHidden()
  await home.focus()
  await expect(hint).toBeVisible()

  await target.click()
  await expectPath(page, sessionHref(sessions[23].id))
})

test.describe("Sessions on a touch desktop", () => {
  test.use({ hasTouch: true })

  test("long session titles remain contained in compact rows", async ({ page }) => {
    const long = {
      id: "ses_tab_long",
      title: "A long session title that overflows the available sidebar width",
    }

    await mockWorkspace(page, {
      name: "Tabs",
      sessions: [long],
      seed: { settings: { navigation: { rowDetails: "compact" } } },
    })
    await page.goto(sessionHref(long.id))

    const tab = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"] [data-titlebar-tab]')
    await expect(tab).toHaveAttribute("data-title-overflow", "true")
    await expect(tab.getByRole("button", { name: "Close tab", exact: true })).toHaveCount(0)
  })
})

test("collapsed Sessions sidebar reopens from the session screen", async ({ page }) => {
  await mockWorkspace(page, {
    name: "Tabs",
    sessions: [a],
    seed: {
      settings: { appearance: { sidebarOpen: false } },
    },
  })
  await page.goto(sessionHref(a.id))

  const sidebar = page.locator('[data-slot="vertical-tabs-sidebar"]')
  await expect(sidebar).toHaveAttribute("data-state", "closed")
  await page
    .locator('[data-slot="collapsed-sidebar-toggle"]')
    .getByRole("button", { name: "Toggle sidebar", exact: true })
    .click()
  await expect(sidebar).toHaveAttribute("data-state", "open")
  await expect(
    sidebar.locator('[data-component="navigation-list"] [data-slot="navigation-row"]').filter({ hasText: a.title }),
  ).toBeVisible()
  await expect(sidebar.getByRole("button", { name: "Toggle sidebar", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  )
})

test("the collapsed sidebar peeks from a resting toggle, Escape cancels a pending peek, and a click docks it", async ({
  page,
}) => {
  await mockWorkspace(page, {
    name: "Tabs",
    sessions: [a],
    seed: { settings: { appearance: { sidebarOpen: false } } },
  })
  await page.goto(sessionHref(a.id))

  const sidebar = page.locator('[data-slot="vertical-tabs-sidebar"]')

  const toggle = page
    .locator('[data-slot="collapsed-sidebar-toggle"]')
    .getByRole("button", { name: "Toggle sidebar", exact: true })

  await expect(sidebar).toHaveAttribute("data-state", "closed")
  await expect(toggle).toBeVisible()
  // Pause at a fixed offset from an explicit install time.
  const start = Date.now()
  await page.clock.install({ time: start })
  await page.clock.pauseAt(start + 10_000)

  // The toggle's 500ms dwell, cut short by Escape, never peeks.
  await toggle.hover()
  await page.keyboard.press("Escape")
  await page.clock.runFor(600)
  await expect(sidebar).not.toHaveAttribute("data-peek")

  await page.mouse.move(600, 400)
  await toggle.hover()
  await page.clock.runFor(600)
  await expect(sidebar).toHaveAttribute("data-peek", "")

  // Docking from the peek hands the sidebar over, and the peek ends once the dock lands.
  await toggle.click()
  await page.clock.runFor(2000)
  await expect(sidebar).toHaveAttribute("data-state", "open")
  await expect(sidebar).not.toHaveAttribute("data-peek")
  await expect(
    sidebar.locator('[data-component="navigation-list"] [data-slot="navigation-row"]').filter({ hasText: a.title }),
  ).toBeVisible()
})

test("session preview opens cold, switches between rows, and closes outside the list", async ({ page }) => {
  const d = { id: "ses_tab_d", title: "Library" }
  await mockWorkspace(page, {
    name: "Tabs",
    sessions: [a, b, c, d],
    seed: { settings: { navigation: { show: "all", rowDetails: "compact" } } },
  })
  await page.goto(sessionHref(a.id))
  const sidebar = page.locator('[data-component="navigation-list"]')
  const rows = sidebar.locator('[data-slot="navigation-row"]')
  const tabB = rows.filter({ has: page.locator(`a[href="${sessionHref(b.id)}"]`) })
  const tabC = rows.filter({ has: page.locator(`a[href="${sessionHref(c.id)}"]`) })
  const preview = page.locator('[data-component="session-tab-popover"]')
  await expect(rows).toHaveCount(4)
  await expect(tabB).toContainText(b.title)
  await expect(tabC).toContainText(c.title)
  // Until it is paused the installed clock follows real time, and it starts slightly ahead of the runner's wall clock,
  // so `pauseAt(new Date())` can name an instant the page has already passed. Pause at a fixed offset from an explicit
  // install time instead; the offset only has to outlast the real time between the two calls.
  const start = Date.now()
  await page.clock.install({ time: start })
  await page.clock.pauseAt(start + 10_000)
  await tabB.hover()
  await page.clock.runFor(700)
  await expect(preview).toHaveCount(0)
  await page.clock.runFor(50)
  await expect(preview).toContainText(b.title)
  await page.clock.runFor(10_000)
  await expect(preview).toContainText(b.title)

  await tabC.hover()
  await page.clock.runFor(20)
  await expect(preview).toHaveCount(1)
  await expect(preview).toContainText(c.title)

  await expect(preview).toHaveCSS("pointer-events", "none")
  await rows.filter({ has: page.locator(`a[href="${sessionHref(d.id)}"]`) }).hover()
  await page.clock.runFor(20)
  await expect(preview).toHaveCount(1)
  await expect(preview).toContainText(d.title)
  const card = await preview.boundingBox()

  if (!card) throw new Error("tab preview has no bounding box")
  // The card is informational: entering its painted area leaves the list.
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
  await page.clock.runFor(20)
  await expect(preview).toHaveCount(0)
})

test("opening a session on another server reads from that server", async ({ page }) => {
  const sessionA = session({ id: "ses_server_a", directory: "C:/server-a", title: "Server A session" })
  const sessionB = session({ id: "ses_server_b", directory: "/home/server-b", title: "Server B session" })
  const requests: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "OPTIONS") requests.push(request.url())
  })
  await twoServers(page, { a: [sessionA], b: [sessionB] })
  await page.goto(sessionHref(sessionA.id))
  await expectSessionTitle(page, sessionA.title)

  await page.locator(`[data-component="navigation-list"] a[href="${sessionHref(sessionB.id, REMOTE_SERVER)}"]`).click()

  await expectPath(page, sessionHref(sessionB.id, REMOTE_SERVER))
  await expectSessionTitle(page, sessionB.title)
  const reads = requests.filter((url) => url.includes(`/session/${sessionB.id}`))
  expect(reads.length).toBeGreaterThan(0)
  expect(reads.filter((url) => !url.startsWith(REMOTE_SERVER))).toEqual([])
})

test("a remote session stays busy while a child session runs", async ({ page }) => {
  const sessionA = session({ id: "ses_server_a", directory: "C:/server-a", title: "Server A session" })
  const sessionB = session({ id: "ses_server_b", directory: "/home/server-b", title: "Server B session" })
  const child = session({ id: "ses_server_b_child", directory: sessionB.directory, parentID: sessionB.id })
  await twoServers(page, { a: [sessionA], b: [sessionB, child], running: child.id })
  await page.goto(sessionHref(sessionB.id, REMOTE_SERVER))
  await expectSessionTitle(page, sessionB.title)

  const tabB = page.locator(
    `[data-component="navigation-list"] [data-slot="navigation-row"]:has(a[href="${sessionHref(sessionB.id, REMOTE_SERVER)}"])`,
  )
  const tabA = page.locator(
    `[data-component="navigation-list"] [data-slot="navigation-row"]:has(a[href="${sessionHref(sessionA.id)}"])`,
  )
  await expect(tabB.locator('[data-component="activity-ring"]')).toBeVisible()
  await expect(tabA.locator("[data-titlebar-tab-title]")).toHaveText(sessionA.title)
  await expect(tabA.locator('[data-component="activity-ring"]')).toBeHidden()
})

test("inactive sessions stay busy while work waits in their inbox, and pulse on a new prompt", async ({ page }) => {
  // An inactive tab reads its inbox after a delay. The mock's inbox never gains pushed items, so a prompt pushed
  // before that read starts would be replaced by the older snapshot.
  const inboxC = page.waitForResponse(new RegExp(`/api/session/${c.id}/inbox(\\?|$)`))

  const workspace = await openSession(page, {
    name: "TabInbox",
    sessions: [a, b, c],
    seed: { tabs: [b.id, c.id] },
    inbox: [
      {
        id: "inb_tab_b",
        sessionID: b.id,
        time: { created: 1 },
        type: "user",
        payload: { text: "Queued follow-up" },
        delivery: "queue",
      },
      // Parked synthetic context, such as a user shell's output, waits without work.
      {
        id: "inb_tab_c",
        sessionID: c.id,
        time: { created: 1 },
        type: "synthetic",
        payload: { text: "Shell output", description: "Shell finished" },
        delivery: "steer",
      },
    ],
  })

  const tab = (id: string) =>
    page.locator(`[data-component="navigation-list"] [data-slot="navigation-row"]:has(a[href="${sessionHref(id)}"])`)
  const progress = '[data-component="activity-ring"]'

  await expect(tab(b.id).locator(progress)).toBeVisible()
  await inboxC
  await expect(tab(c.id).locator("[data-titlebar-tab-title]")).toHaveText(c.title)
  await expect(tab(c.id).locator(progress)).toBeHidden()
  await expect(tab(c.id).locator('[data-slot="tab-prompt-pulse"]')).toHaveCount(0)
  // The pulse lasts one animation, so record that it appeared rather than racing its removal.
  await tab(c.id).evaluate((element) => {
    const observer = new MutationObserver(() => {
      if (!element.querySelector('[data-slot="tab-prompt-pulse"]')) return
      element.setAttribute("data-test-pulsed", "")
      observer.disconnect()
    })

    observer.observe(element, { childList: true, subtree: true })
  })

  await workspace.push([
    {
      id: "evt_tab_c_prompt",
      created: 2,
      type: "session.inbox.enqueued",
      durable: { aggregateID: c.id, seq: 1, version: 1 },
      data: {
        sessionID: c.id,
        inboxID: "inb_tab_c_prompt",
        item: { type: "user", payload: { text: "Another client's prompt" }, delivery: "queue" },
      },
    } satisfies Extract<OpenCodeEvent, { type: "session.inbox.enqueued" }>,
  ])

  await expect(tab(c.id)).toHaveAttribute("data-test-pulsed", "")
  await expect(tab(c.id).locator('[data-slot="tab-prompt-pulse"]')).toHaveCount(0)
  await expect(tab(c.id).locator(progress)).toBeVisible()
  await expect(tab(a.id).locator('[data-slot="tab-prompt-pulse"]')).toHaveCount(0)
})

test("switching between busy sessions keeps the busy indicators and the activity capsule at rest", async ({ page }) => {
  const children = [
    { id: "ses_tab_a_child", title: "Map the orchard", parentID: a.id },
    { id: "ses_tab_b_child", title: "Chart the harbor", parentID: b.id },
  ]

  await mockWorkspace(page, {
    name: "TabActivity",
    sessions: [a, b, ...children],
    sessionStatus: Object.fromEntries(children.map((child) => [child.id, { type: "running" as const }])),
    seed: { tabs: [a.id, b.id] },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)

  const sidebar = page.locator('[data-component="navigation-list"]')
  const indicators = sidebar.locator('[data-component="activity-ring"]')
  const capsule = page.locator('[data-slot="session-activity-chip"]')
  await expect(indicators).toHaveCount(2)
  await expect(capsule).toHaveText("1 subagent")
  await expect(capsule).toHaveCSS("opacity", "1")

  // Record any capsule animation or any moment without a capsule, and mark the indicators to compare them later. The
  // capsule's spinner always runs its own phase-synced loop, so only an animation of the capsule itself counts.
  await page.evaluate(() => {
    const record = document.documentElement
    document.addEventListener("animationstart", (event) => {
      if (event.target instanceof Element && event.target.matches('[data-slot="session-activity-chip"]'))
        record.setAttribute("data-test-capsule-animated", "")
    })
    new MutationObserver(() => {
      if (!document.querySelector('[data-slot="session-activity-chip"]'))
        record.setAttribute("data-test-capsule-missing", "")
    }).observe(document.body, { childList: true, subtree: true })
    document
      .querySelectorAll('[data-component="navigation-list"] [data-component="activity-ring"]')
      .forEach((element) => element.setAttribute("data-test-before-switch", ""))
  })

  await sidebar.locator(`a[href="${sessionHref(b.id)}"]`).click()
  await expectSessionTitle(page, b.title)
  await expect(page.locator('[data-component="session-activity-chips"]')).toHaveCount(1)
  await expect(capsule).toHaveText("1 subagent")
  await capsule.click()
  await expect(page.locator('[data-slot="session-activity-panel"]')).toContainText(children[1]!.title)

  await expect(indicators.and(page.locator("[data-test-before-switch]"))).toHaveCount(2)
  await expect(page.locator("html")).not.toHaveAttribute("data-test-capsule-missing")
  await expect(page.locator("html")).not.toHaveAttribute("data-test-capsule-animated")
})

test("selecting a session with waiting work waits for its transcript instead of showing only the inbox", async ({
  page,
}) => {
  await openSession(page, {
    name: "TabInboxTranscript",
    sessions: [a, b],
    seed: { tabs: [b.id] },
    pageMessages: (id) => ({
      items:
        id === b.id ? [{ id: "msg_tab_b_history", type: "user", text: "Earlier prompt", time: { created: 1 } }] : [],
    }),
    inbox: [
      {
        id: "inb_tab_b_steer",
        sessionID: b.id,
        time: { created: 2 },
        type: "user",
        payload: { text: "Pending steer" },
        delivery: "steer",
      },
    ],
  })
  const tabB = page.locator(
    `[data-component="navigation-list"] [data-slot="navigation-row"]:has(a[href="${sessionHref(b.id)}"])`,
  )
  // The inactive tab read its inbox, which materializes the pending steer as a transcript row.
  await expect(tabB.locator('[data-component="activity-ring"]')).toBeVisible()

  const transcript = await holdRoute(page, (url) => url.pathname === `/api/session/${b.id}/message`)
  await page.locator(`[data-component="navigation-list"] a[href="${sessionHref(b.id)}"]`).click()
  await transcript.arrived
  await expect(page.locator("[data-timeline-virtual-content]")).toHaveCount(0)

  transcript.release()
  await expect(page.locator('[data-timeline-row="UserMessage"][data-message-id="msg_tab_b_history"]')).toContainText(
    "Earlier prompt",
  )
  await expect(page.locator('[data-timeline-row="UserMessage"][data-message-id="inb_tab_b_steer"]')).toContainText(
    "Pending steer",
  )
})

test("inactive sessions load attention and inbox, but read the transcript only on selection", async ({ page }) => {
  const reads: string[] = []
  const mutations: string[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/api/") && !response.ok())
      errors.push(`HTTP ${response.status()}: ${response.url()}`)
  })
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (!path.startsWith("/api/")) return

    if (request.method() === "GET") reads.push(path)

    if (request.method() === "DELETE" || /\/(interrupt|prompt)$/.test(path)) mutations.push(path)
  })
  const state = { text: "Original fixture answer" }
  await mockStressTimeline(page, {
    sessionStatus: { [fixture.childID]: { type: "running" } },
    pageMessages: (id) => ({
      items: [
        { id: `msg_${id}_user`, type: "user", text: "Review the renderer change", time: { created: 1 } },
        {
          id: `msg_${id}_assistant`,
          type: "assistant",
          agent: "build",
          model: { id: "claude-opus-4-6", providerID: "opencode" },
          content: [{ type: "text", text: state.text }],
          time: { created: 2, completed: 3 },
        },
      ],
    }),
  })
  await seed(page, {
    tabs: [fixture.sourceID, fixture.targetID, fixture.childID],
  })

  const attention = Promise.all([
    ...["permission", "form", "inbox"].map((kind) =>
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === `/api/session/${fixture.childID}/${kind}`,
      ),
    ),
    page.waitForResponse((response) => new URL(response.url()).pathname === `/api/session/${fixture.targetID}/inbox`),
  ])

  await page.goto(sessionHref(fixture.sourceID))
  await expectSessionTitle(page, fixture.expected.sourceTitle)
  await expect(page.locator(`[data-timeline-part-id="msg_${fixture.sourceID}_assistant:text:0"]`)).toContainText(
    state.text,
  )
  await attention
  expect(reads.filter((path) => path === `/api/session/${fixture.targetID}/permission`)).toEqual([])
  expect(reads.filter((path) => path === `/api/session/${fixture.targetID}/form`)).toEqual([])

  state.text = "Latest fixture answer after session switch"
  await page.locator(`[data-component="navigation-list"] a[href="${sessionHref(fixture.targetID)}"]`).click()
  await expectSessionTitle(page, fixture.expected.targetTitle)
  await expect(page.locator(`[data-timeline-part-id="msg_${fixture.targetID}_assistant:text:0"]`)).toContainText(
    state.text,
  )

  // Every session reads its inbox once, since waiting work keeps a session busy; selection reuses that read.
  for (const id of [fixture.sourceID, fixture.targetID, fixture.childID])
    expect(reads.filter((path) => path === `/api/session/${id}/inbox`)).toHaveLength(1)

  for (const id of [fixture.sourceID, fixture.targetID])
    expect(reads.filter((path) => path === `/api/session/${id}/message`)).toHaveLength(1)

  expect(reads.filter((path) => path === `/api/session/${fixture.childID}/message`)).toEqual([])
  expect(mutations).toEqual([])
  expect(errors).toEqual([])
})

test("five workspace sessions stay rendered and reactive through repeated switches", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })

  const sessions = Array.from({ length: 5 }, (_, index) => ({
    ...fixture.sessions[0]!,
    id: `ses_workspace_cycle_${index}`,
    directory: `${fixture.directory}/worktree-${index}`,
    title: `Workspace session ${index}`,
  }))

  const mock = await mockStressTimeline(page, {
    sessions,
    pageMessages: (id) => ({
      items: [
        { id: `msg_user_${id}`, type: "user", text: `Prompt for ${id}`, time: { created: 1 } },
        {
          id: `msg_assistant_${id}`,
          type: "assistant",
          agent: "build",
          model: { id: "claude-opus-4-6", providerID: "opencode" },
          time: { created: 2, completed: 3 },
          content: [{ type: "text", text: `Answer for ${id}` }],
        },
      ] satisfies SessionMessageInfo[],
    }),
  })

  // Each worktree session resolves to its own location in the shared project (the mock echoes the requested one).
  await seed(page, {
    tabs: [],
  })
  await page.goto(sessionHref(sessions[0]!.id))
  await expect(page.getByText(`Answer for ${sessions[0]!.id}`, { exact: true })).toBeVisible()

  for (const item of [...sessions.slice(1), ...sessions, ...sessions.toReversed()]) {
    await page.locator(`[data-component="navigation-list"] a[href="${sessionHref(item.id)}"]`).click()
    await expect(page.locator(`[data-timeline-part-id="msg_assistant_${item.id}:text:0"]`)).toBeVisible()
    await expect(page.locator("[data-timeline-virtual-content]")).toHaveCSS("visibility", "visible")
  }

  const active = sessions[0]!
  await mock.push([
    {
      id: "evt_workspace_cycle_update",
      created: 4,
      type: "session.text.ended",
      location: { directory: active.directory },
      durable: { aggregateID: active.id, seq: 0, version: 1 },
      data: {
        sessionID: active.id,
        assistantMessageID: `msg_assistant_${active.id}`,
        ordinal: 0,
        text: "Still receiving updates",
      },
    },
  ])
  await expect(page.getByText("Still receiving updates", { exact: true })).toBeVisible()
})

test("each session shows its own file tab after a switch to a session in another folder", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/FolderSwitch"
  const alpha = { id: "ses_folderswitch_alpha", title: "Folder switch alpha" }
  const beta = { id: "ses_folderswitch_beta", title: "Folder switch beta" }
  const other = { id: "ses_folderswitch_other", title: "Folder switch other", directory: "C:/OpenCode/FolderOther" }
  await openSession(page, {
    name: "FolderSwitch",
    sessions: [alpha, beta, other],
    fileList: (path) => (path ? [] : ["greet.ts", "guide.md", "notes.txt"].map((file) => fileNode(directory, file))),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      settings: { navigation: { mode: "sessions", show: "all", groupBy: "none" } },
      panes: Object.fromEntries([alpha, beta, other].map((item) => [item.id, { review: true }])),
    },
  })
  const panel = page.locator("#review-panel")

  const shows = async (file: string) => {
    await expect(panel.getByRole("tab", { name: file, exact: true })).toHaveAttribute("aria-selected", "true")
    await expect(panel.getByText(`contents:${file}`, { exact: true })).toBeVisible()
  }

  const visit = async (target: { id: string; title: string }) => {
    await page.locator(`[data-component="navigation-list"] a[href="${sessionHref(target.id)}"]`).click()
    await expectSessionTitle(page, target.title)
  }

  const open = async (file: string) => {
    await openFileLauncher(panel)
    await panel.getByRole("treeitem", { name: file, exact: true }).click()
    await shows(file)
  }

  await open("greet.ts")
  await visit(other)
  await open("notes.txt")
  await visit(beta)
  await open("guide.md")

  // The session screen stays mounted while the route moves between folders, and each session reads its own folder.
  for (const [target, file] of [
    [alpha, "greet.ts"],
    [other, "notes.txt"],
    [beta, "guide.md"],
    [other, "notes.txt"],
    [alpha, "greet.ts"],
  ] as const) {
    await visit(target)
    await shows(file)
  }
})

test("tab shortcuts cycle side-panel tabs when the side panel is focused with multiple tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/SidePanelTabs"
  const alpha = { id: "ses_side_tabs_alpha", title: "Side tabs alpha" }
  const beta = { id: "ses_side_tabs_beta", title: "Side tabs beta" }
  await openSession(page, {
    name: "SidePanelTabs",
    sessions: [alpha, beta],
    fileList: (path) => (path ? [] : ["README.md"].map((file) => fileNode(directory, file))),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { [alpha.id]: { review: true }, [beta.id]: { review: true } },
      storage: reviewTabs(directory, alpha.id),
    },
  })

  const panel = page.locator("#review-panel")
  const reviewTab = panel.getByRole("tab", { name: "Review", exact: true })
  const fileTab = panel.getByRole("tab", { name: "README.md", exact: true })
  const composer = page.getByRole("textbox", { name: "Prompt", exact: true })

  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:README.md", { exact: true })).toBeVisible()

  // Outside the side panel, the shortcuts cycle visible sessions.
  await composer.click()
  await page.keyboard.press("Control+Tab")
  await expectPath(page, sessionHref(beta.id))
  await page.keyboard.press("ControlOrMeta+Alt+ArrowLeft")
  await expectPath(page, sessionHref(alpha.id))
  await expect(fileTab).toHaveAttribute("aria-selected", "true")

  // Focus inside the side panel cycles the drawn side-panel tabs and keeps focus inside the side panel.
  await panel.getByText("contents:README.md", { exact: true }).click()
  await page.keyboard.press("Control+Tab")
  await expect(reviewTab).toHaveAttribute("aria-selected", "true")
  await expectPath(page, sessionHref(alpha.id))

  await page.keyboard.press("Control+Tab")
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await expectPath(page, sessionHref(alpha.id))

  await page.keyboard.press("Control+Shift+Tab")
  await expect(reviewTab).toHaveAttribute("aria-selected", "true")
  await expectPath(page, sessionHref(alpha.id))

  await page.keyboard.press("ControlOrMeta+Alt+ArrowRight")
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await expectPath(page, sessionHref(alpha.id))

  await page.keyboard.press("ControlOrMeta+Alt+ArrowLeft")
  await expect(reviewTab).toHaveAttribute("aria-selected", "true")
  await expectPath(page, sessionHref(alpha.id))

  // Once only one side-panel tab remains, the shortcut cycles sessions again.
  await page.keyboard.press("Control+Tab")
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ControlOrMeta+w")
  await expect(fileTab).toHaveCount(0)
  await expect(reviewTab).toHaveAttribute("aria-selected", "true")
  await reviewTab.click()
  await page.keyboard.press("Control+Tab")
  await expectPath(page, sessionHref(beta.id))
})

test("⌘W past the side panel's last tab keeps the session", async ({ page }) => {
  const alpha = await emptySidePanel(page)
  await page.keyboard.press("ControlOrMeta+w")
  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(alpha.id))
})

test("⌘⇧T brings back a side tab and opens the side panel it closed with", async ({ page }) => {
  await emptySidePanel(page)
  const panel = page.locator("#review-panel")

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+t")
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await expect(panel.getByRole("tab", { selected: true })).toHaveCount(1)
})

test("⌘W past the side panel's last tab keeps the session when focus leaves the panel just after", async ({ page }) => {
  // Stands in for a panel that hands focus back after its close rather than during it.
  await page.addInitScript(() => {
    const observer = new MutationObserver((records) => {
      const hidden = records.some(
        (record) =>
          record.target instanceof Element &&
          record.target.id === "review-panel" &&
          record.target.getAttribute("aria-hidden") === "true",
      )

      if (!hidden) return
      observer.disconnect()
      document.querySelector<HTMLElement>('[data-component="composer-editor"]')?.focus()
    })

    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["aria-hidden"] })
  })

  const alpha = await emptySidePanel(page)
  const composer = page.getByRole("textbox", { name: "Prompt", exact: true })
  await expect(composer).toBeFocused()
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(alpha.id))
})

test("⌘W in the side panel closes its empty panel and keeps the session", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const alpha = { id: "ses_side_new_alpha", title: "Side new alpha" }
  const beta = { id: "ses_side_new_beta", title: "Side new beta" }
  await openSession(page, { name: "SideCloseNewTab", sessions: [alpha, beta] })

  const panel = page.locator("#review-panel")
  const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
  const composer = page.getByRole("textbox", { name: "Prompt", exact: true })

  await composer.click()
  await page.keyboard.press("ControlOrMeta+Shift+R")
  await expect(panel.getByRole("tab")).toHaveCount(0)
  await expect(panel.getByRole("button", { name: /^Open file/ })).toBeVisible()
  await expect.poll(() => panel.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  // A launcher row in the empty side panel holds focus as ⌘W closes the panel.
  await panel.getByRole("button", { name: /^Open file/ }).focus()

  // With zero tabs, ⌘W closes the empty panel and returns focus to the composer.
  await page.keyboard.press("ControlOrMeta+w")
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(composer).toBeFocused()

  // One press too many closes nothing rather than the session.
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(alpha.id))

  // With no panel open, ⌘W from the composer keeps the session.
  await composer.click()
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(alpha.id))
})

// Windows has no native menu bar: the titlebar menu owns Paste, which only the desktop edit action can perform.
test("the Windows titlebar menu pastes through the desktop edit action", async ({ page }) => {
  await mockWorkspace(page, { name: "WindowsMenu", sessions: [] })
  await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER })}`)
  await page.getByRole("button", { name: "OpenCode menu", exact: true }).click()
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  const paste = page.getByRole("menuitem", { name: /^Paste/ })
  await expect(paste).toHaveText("PasteCtrl+V")
  await paste.click()
  await expect(page.getByRole("status", { name: "Desktop menu actions" })).toHaveText("edit.paste")
})

// #63095: hovering down the parent items left every submenu open, stacked on top of each other. Closing each one as
// soon as the pointer left it then showed no submenu until the next opened, so the menu blinked on every item.
test("the Windows titlebar menu swaps one submenu for the next as the pointer moves down its parent items", async ({
  page,
}) => {
  await page.clock.install()
  await mockWorkspace(page, { name: "WindowsMenu", sessions: [] })
  await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER })}`)
  await page.getByRole("button", { name: "OpenCode menu", exact: true }).click()
  const parents = ["File", "Edit", "View"].map((name) => page.getByRole("menuitem", { name, exact: true }))
  const submenus = page.locator('[role="menu"].desktop-app-menu-sub')

  // Keep the hover delay from elapsing while Playwright moves the pointer and checks the old submenu.
  await holdClock(page)

  for (const [index, parent] of parents.entries()) {
    const box = (await parent.boundingBox())!
    // Down and to the left, away from the open submenu, so the pointer isn't heading for it.
    await page.mouse.move(box.x + box.width / 2 - index * 20, box.y + box.height / 2, { steps: 4 })
    await expect(parent).toHaveAttribute("data-highlighted", "")

    if (index > 0) await expect(parents[index - 1]).toHaveAttribute("aria-expanded", "true")
    await expect(parent).toHaveAttribute("aria-expanded", "false")
    // Kobalte's hover delay.
    await page.clock.runFor(100)
    await expect(parent).toHaveAttribute("aria-expanded", "true")
    await expect(submenus).toHaveCount(1)
  }
})

// #59613: crossing the other parent items on the way to a submenu's lower items closed it and opened theirs.
test("the Windows titlebar menu keeps a submenu open while the pointer crosses other parent items to reach it", async ({
  page,
}) => {
  await page.clock.install()
  await mockWorkspace(page, { name: "WindowsMenu", sessions: [] })
  await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER })}`)
  await page.getByRole("button", { name: "OpenCode menu", exact: true }).click()
  const file = page.getByRole("menuitem", { name: "File", exact: true })
  const fileBox = (await file.boundingBox())!
  const from = { x: fileBox.x + fileBox.width / 2, y: fileBox.y + fileBox.height / 2 }
  await page.mouse.move(from.x, from.y, { steps: 4 })
  await page.clock.runFor(100)
  const closeWindow = page.getByRole("menuitem", { name: /^Close Window/ })
  const target = (await closeWindow.boundingBox())!
  const to = { x: target.x + 20, y: target.y + target.height / 2 }
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 4)

  // A slow, straight move at 125px a second: it stays longer than the hover delay on each item it crosses, and the
  // whole trip takes longer than the 300ms that Kobalte keeps the way to a submenu open.
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(from.x + ((to.x - from.x) * step) / steps, from.y + ((to.y - from.y) * step) / steps)
    await page.clock.runFor(32)
  }

  await expect(closeWindow).toHaveAttribute("data-highlighted", "")
  await expect(file).toHaveAttribute("aria-expanded", "true")
  await expect(page.locator('[role="menu"].desktop-app-menu-sub')).toHaveCount(1)
})

// Moving down the parent items while drifting right kept the way to the open submenu alive, so the highlight stayed on
// the item that opened it while the pointer crossed the next ones.
test("the Windows titlebar menu highlights each parent item the pointer drifts down across", async ({ page }) => {
  await page.clock.install()
  await mockWorkspace(page, { name: "WindowsMenu", sessions: [] })
  await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER })}`)
  await page.getByRole("button", { name: "OpenCode menu", exact: true }).click()
  const view = page.getByRole("menuitem", { name: "View", exact: true })
  const box = (await view.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(from.x, from.y, { steps: 4 })
  await page.clock.runFor(100)
  await expect(view).toHaveAttribute("aria-expanded", "true")
  const go = page.getByRole("menuitem", { name: "Go", exact: true })
  const target = (await go.boundingBox())!

  // 1px right for every 4px down, a frame at a time, until the pointer is a few pixels inside Go.
  for (let step = 1; from.y + step * 4 < target.y + 8; step++) {
    await page.mouse.move(from.x + step, from.y + step * 4)
    await page.clock.runFor(16)
  }

  await expect(go).toHaveAttribute("data-highlighted", "")
})

test("the Windows menu shares the vertical sidebar's icon lane", async ({ page }) => {
  await mockWorkspace(page, {
    name: "WindowsMenu",
    sessions: [],
    seed: { settings: { appearance: { tabLayout: "vertical" } } },
  })
  await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER })}`)

  const menu = page.getByRole("button", { name: "OpenCode menu", exact: true }).locator("svg")

  const home = page.locator('[data-action="vertical-tabs-home"] svg')
  await expect(home).toBeVisible()
  await expect.poll(async () => [(await menu.boundingBox())?.x, (await home.boundingBox())?.x]).toEqual([19, 19])
})

// #65864: Linux hides the top titlebar in vertical tabs and Inbox, so the app menu moves into the sidebar header.
test("the Linux app menu renders in the vertical sidebar header without duplicating", async ({ page }) => {
  await mockWorkspace(page, {
    name: "LinuxMenu",
    sessions: [],
    seed: { settings: { appearance: { tabLayout: "inbox" } } },
  })
  await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER, os: "linux" })}`)

  const button = page
    .locator('[data-slot="sidebar-header"]')
    .getByRole("button", { name: "OpenCode menu", exact: true })

  const home = page.locator('[data-action="vertical-tabs-home"] svg')
  await expect(home).toBeVisible()
  await expect(button).toBeVisible()
  await expect(page.locator('[data-component="desktop-icon-button"]')).toHaveCount(1)
  await expect
    .poll(async () => [(await button.locator("svg").boundingBox())?.x, (await home.boundingBox())?.x])
    .toEqual([19, 19])

  await button.click()
  await page.getByRole("menuitem", { name: "File", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Settings/ }).click()
  await expect(page.getByRole("heading", { name: "General" })).toBeVisible()
})

for (const row of [
  { name: "the Sessions sidebar", width: 1280, settings: {}, position: { x: 20, y: 25 } },
  {
    name: "bottom session view tabs",
    width: 700,
    settings: { general: { mobileTitlebarPosition: "bottom" } },
    position: { x: 14, y: 15 },
  },
]) {
  test(`macOS traffic lights center on the header line with ${row.name}`, async ({ page }) => {
    await page.setViewportSize({ width: row.width, height: 720 })
    await mockWorkspace(page, { name: "TrafficLights", sessions: [], seed: { settings: row.settings } })
    await page.goto(`/e2e/utils/windows-menu.html?${new URLSearchParams({ server: SERVER, os: "macos" })}`)
    await expect(page.getByRole("status", { name: "Traffic lights" })).toHaveText(JSON.stringify(row.position))
  })
}

// Server A is the default origin; B is a remote that answers only for its own directories.
async function twoServers(
  page: Page,
  input: {
    a: ReturnType<typeof session>[]
    b: ReturnType<typeof session>[]
    running?: string
  },
) {
  const config = (sessions: ReturnType<typeof session>[], id: string) => {
    const directory = String(sessions[0]!.directory)

    return {
      directory,
      project: project({ id, directory }),
      provider: NO_PROVIDER,
      sessions,
      pageMessages: () => ({ items: [] }),
      strictDirectory: true,
    }
  }

  await mockServers(page, {
    [SERVER]: config(input.a, "proj_server_a"),
    [REMOTE_SERVER]: {
      ...config(input.b, "proj_server_b"),
      sessionStatus: input.running ? { [input.running]: { type: "running" } } : {},
    },
  })
  await seed(page, {
    servers: [REMOTE_SERVER],
    tabs: [input.a[0]!.id, { session: input.b[0]!.id, server: REMOTE_SERVER }],
  })
}

test("loads a session's transcript while the pointer rests on its row, and not when it passes over", async ({
  page,
}) => {
  const requested: string[] = []
  page.on("request", (request) => {
    const id = new URL(request.url()).pathname.match(/^\/api\/session\/([^/]+)\/message$/)?.[1]

    if (id && request.method() === "GET") requested.push(id)
  })

  await mockWorkspace(page, {
    name: "HoverPrefetch",
    sessions: [a, b, c],
    pageMessages: pageMessagesFrom(
      Object.fromEntries(
        [a, b, c].map((item): [string, SessionMessageInfo[]] => [
          item.id,
          [{ id: `msg_${item.id}`, type: "user", time: { created: 1700000000000 }, text: item.title }],
        ]),
      ),
    ),
    seed: { tabs: [] },
  })
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  const tab = (id: string) => page.locator(`[data-component="navigation-list"] a[href="${sessionHref(id, SERVER)}"]`)
  const message = (id: string) => page.locator(`[data-timeline-virtual-content] [data-message-id="msg_${id}"]`)
  await expect(message(a.id)).toBeVisible()
  await expect(tab(c.id)).toBeVisible()
  await expect(tab(b.id)).toBeVisible()

  // Raw moves keep the pass well under the dwell, which hover() actionability checks can exceed on slow runners.
  const [passed, rest] = await Promise.all([tab(c.id).boundingBox(), tab(a.id).boundingBox()])

  await page.mouse.move(passed!.x + passed!.width / 2, passed!.y + passed!.height / 2)
  await page.mouse.move(rest!.x + rest!.width / 2, rest!.y + rest!.height / 2)
  await tab(b.id).hover()
  await expect.poll(() => requested.includes(b.id)).toBe(true)
  // A dwell started by the pass would have fired before the one on the rested tab.
  expect(requested).not.toContain(c.id)

  await tab(b.id).click()
  await expect(message(b.id)).toBeVisible()
  expect(requested.filter((id) => id === b.id)).toHaveLength(1)
})

test("⌘W in a focused Context tab closes it, then the panel, and keeps the session", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const alpha = { id: "ses_side_context_alpha", title: "Side context alpha" }
  const beta = { id: "ses_side_context_beta", title: "Side context beta" }
  await openSession(page, { name: "SideCloseContext", sessions: [alpha, beta] })

  const panel = page.locator("#review-panel")
  const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
  const context = panel.getByRole("tab", { name: "Context", exact: true })

  await page.getByRole("button", { name: "Toggle session context" }).click()
  await expect(context).toHaveAttribute("aria-selected", "true")
  await panel.click({ position: { x: 100, y: 300 } })
  await page.keyboard.press("ControlOrMeta+w")
  await expect(context).toHaveCount(0)
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expectPath(page, sessionHref(alpha.id))
})

test("with the side panel open, ⌘W closes its tabs from the composer and ⌘⇧T reopens them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/SideCloseAnywhere"
  const alpha = { id: "ses_side_anywhere_alpha", title: "Side anywhere alpha" }
  const beta = { id: "ses_side_anywhere_beta", title: "Side anywhere beta" }
  await openSession(page, {
    name: "SideCloseAnywhere",
    sessions: [alpha, beta],
    fileList: (path) => (path ? [] : ["README.md"].map((file) => fileNode(directory, file))),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { [alpha.id]: { review: true }, [beta.id]: { review: true } },
      storage: reviewTabs(directory, alpha.id),
    },
  })

  const panel = page.locator("#review-panel")
  const fileTab = panel.getByRole("tab", { name: "README.md", exact: true })
  const composer = page.getByRole("textbox", { name: "Prompt", exact: true })
  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(fileTab).toHaveAttribute("aria-selected", "true")

  // From the composer, ⌘W closes the side tab, not the session.
  await composer.click()
  await page.keyboard.press("ControlOrMeta+w")
  await expect(fileTab).toHaveCount(0)
  await expectPath(page, sessionHref(alpha.id))

  // Reopen the closed side tab without changing sessions.
  await page.keyboard.press("ControlOrMeta+Shift+t")
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await expectPath(page, sessionHref(alpha.id))
})

// Stops the clock installed by the menu test until that test advances it.
const holdClock = (page: Page) => page.evaluate(() => Date.now()).then((now) => page.clock.pauseAt(now + 1_000))

// Closes Alpha's side tabs with ⌘W until the side panel empties and collapses, as an overshooting hand would.
async function emptySidePanel(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/SideCloseOvershoot"
  const alpha = { id: "ses_side_close_alpha", title: "Side close alpha" }
  const beta = { id: "ses_side_close_beta", title: "Side close beta" }
  await openSession(page, {
    name: "SideCloseOvershoot",
    sessions: [alpha, beta],
    fileList: (path) => (path ? [] : ["README.md"].map((file) => fileNode(directory, file))),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { [alpha.id]: { review: true }, [beta.id]: { review: true } },
      storage: reviewTabs(directory, alpha.id),
    },
  })

  const panel = page.locator("#review-panel")
  const reviewTab = panel.getByRole("tab", { name: "Review", exact: true })
  const fileTab = panel.getByRole("tab", { name: "README.md", exact: true })

  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await panel.getByText("contents:README.md", { exact: true }).click()
  await page.keyboard.press("ControlOrMeta+w")
  await expect(fileTab).toHaveCount(0)
  await expect(reviewTab).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ControlOrMeta+w")
  await expect(panel).toHaveAttribute("aria-hidden", "true")

  return alpha
}

test("opening a session from Sessions keeps the list's scroll position and rows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 })

  const sessions = Array.from({ length: 24 }, (_, index) => ({
    id: `ses_inbox_${String(index).padStart(2, "0")}`,
    title: `Inbox session ${index}`,
    directory: index === 4 ? "C:/OpenCode/Inbox/worktrees/unopened" : "C:/OpenCode/Inbox",
    time: { created: T0, updated: T0 + 100 - index, idle: T0 + index, viewed: T0 + 100 },
  }))

  await mockWorkspace(page, {
    name: "Inbox",
    sessions,
    vcs: { current: "dev", default: "dev" },
    seed: {
      settings: { navigation: { mode: "sessions", show: "all", groupBy: "none" } },
      tabs: [],
    },
  })
  await page.goto("/")

  const list = page.locator('[data-slot="navigation-scroll"]')
  const items = list.locator('[data-slot="navigation-row"]')
  // The compact list sorts by the latest reply (idle), not by updated.
  const target = items.filter({ hasText: "Inbox session 4" })
  await expect(items).toHaveCount(24)
  await target.scrollIntoViewIfNeeded()
  await expect(target).toBeInViewport({ ratio: 1 })
  const offset = await list.evaluate((element) => element.scrollTop)
  expect(offset).toBeGreaterThan(0)
  const row = await target.elementHandle()

  await target.click()
  await expectPath(page, sessionHref("ses_inbox_04"))
  await expect(target).toHaveAttribute("data-selected", "")
  // Opening a session loads it into the client, which updates every section.
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  expect(await target.evaluate((element, before) => element === before, row)).toBe(true)
  expect(await list.evaluate((element) => element.scrollTop)).toBe(offset)
})

test("Sessions opens sessions without shell tabs and keeps the session when close shortcuts are used", async ({
  page,
}) => {
  const prompts: string[] = []

  await mockWorkspace(page, {
    name: "InboxNoTabs",
    sessions: [a, b].map((item) => ({ ...item, created: Date.now() - 60_000 })),
    onPrompt: (input) => void prompts.push(input.sessionID),
  })
  await page.goto("/")

  const rows = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]')

  const editor = page.locator('[data-component="composer-editor"]')

  await rows.filter({ hasText: a.title }).click()
  await expectPath(page, sessionHref(a.id))
  await rows.filter({ hasText: b.title }).click()
  await expectPath(page, sessionHref(b.id))
  await expect(editor).toBeEditable()

  // Shell-tab close shortcuts leave the selected session open.
  await page.keyboard.press("ControlOrMeta+w")
  await page.keyboard.press("ControlOrMeta+Alt+w")
  await page.keyboard.press("ControlOrMeta+Shift+t")
  await expectPath(page, sessionHref(b.id))
  await expect(rows.filter({ hasText: b.title })).toHaveAttribute("data-selected", "")
  await expect(page.locator('[data-slot="titlebar-tabs"], [data-slot="vertical-tabs"]')).toHaveCount(0)

  // Sending from a session with no tab still works, and opens none.
  await editor.fill("Hello from the inbox")
  await editor.press("Enter")
  await expect.poll(() => prompts).toEqual([b.id])
  await expect(page.locator('[data-timeline-row="UserMessage"]')).toContainText("Hello from the inbox")
  await expect(page.locator('[data-slot="titlebar-tabs"], [data-slot="vertical-tabs"]')).toHaveCount(0)
})

test("renaming a Sessions row updates the same session on Home", async ({ page }) => {
  await mockWorkspace(page, {
    name: "RenameInbox",
    sessions: [
      { id: "ses_rename_inbox", title: "Original inbox title" },
      { id: "ses_rename_kept", title: "Unchanged title" },
    ],
    seed: { settings: { navigation: { mode: "sessions", show: "all", groupBy: "none" } }, tabs: [] },
  })
  await page.goto("/")
  const list = page.locator('[data-component="navigation-list"]')

  const home = page.locator('[data-component="home-session-row-container"][data-session-id="ses_rename_inbox"]')

  await expect(home).toContainText("Original inbox title")
  await list
    .locator('[data-slot="navigation-row"]')
    .filter({ hasText: "Original inbox title" })
    .click({ button: "right" })
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
  const editor = list.locator('[data-slot="tab-title"][contenteditable="plaintext-only"]')
  await expect(editor).toBeFocused()
  await editor.fill("Renamed inbox title")
  await editor.press("Enter")
  await expect(list.locator('[data-slot="navigation-row"]').filter({ hasText: "Renamed inbox title" })).toHaveCount(1)
  await expect(list.getByText("Original inbox title", { exact: true })).toHaveCount(0)
  await expect(list.getByText("Unchanged title", { exact: true })).toBeVisible()
  await expect(home).toContainText("Renamed inbox title")
})

test("archiving the open session selects by visible row order, not background tab order", async ({ page }) => {
  const sessions = ["First", "Second", "Third", "Fourth"].map((name, index) => ({
    id: `ses_inbox_next_${index}`,
    title: `${name} inbox row`,
    time: { created: T0, updated: T0, idle: T0 - index, viewed: T0 + 100 },
  }))

  const [first, second, third, fourth] = sessions

  // The tab order differs from the inbox's, so the tab next to each archived session is another row.
  await mockWorkspace(page, {
    name: "ArchiveInboxNext",
    sessions,
    seed: {
      settings: { navigation: { mode: "sessions" } },
      tabs: [second.id, fourth.id, first.id, third.id],
    },
  })
  await page.goto(sessionHref(second.id))
  await expectSessionTitle(page, second.title)

  const items = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]')
  const row = (session: { title: string }) => items.filter({ hasText: session.title })
  await expect(items).toContainText(sessions.map((session) => session.title))
  await expect(row(second)).toHaveAttribute("data-selected", "")

  await row(second).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()

  await expectPath(page, sessionHref(third.id))
  await expect(row(third)).toHaveAttribute("data-selected", "")
  await expect(items).toContainText([first, third, fourth].map((session) => session.title))

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  await expectPath(page, sessionHref(fourth.id))
  await expect(row(fourth)).toHaveAttribute("data-selected", "")
  await expect(items).toContainText([first, fourth].map((session) => session.title))
  await expect(page.getByRole("heading", { name: fourth.title, exact: true })).toBeVisible()

  // The last row has nothing below it, so the row above opens.
  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  await expectPath(page, sessionHref(first.id))
  await expect(row(first)).toHaveAttribute("data-selected", "")
})

test("the Sessions index asks the server for unarchived sessions only", async ({ page }) => {
  await mockWorkspace(page, {
    name: "UnarchivedInbox",
    sessions: [{ id: "ses_unarchived", title: "Unarchived inbox session", time: { created: T0, updated: T0 } }],
    seed: {
      settings: { navigation: { mode: "sessions" } },
      tabs: [],
    },
  })

  // Archived sessions updated more recently would otherwise fill the page and push unarchived ones out of Recent.
  const index = page.waitForRequest((request) => {
    const url = new URL(request.url())

    return (
      request.method() === "GET" &&
      url.pathname === "/api/session" &&
      url.searchParams.get("parentID") === "null" &&
      url.searchParams.get("limit") === "50" &&
      url.searchParams.get("archived") !== "true"
    )
  })

  await page.goto("/")

  expect(new URL((await index).url()).searchParams.get("archived")).toBe("false")
  await expect(page.locator('[data-slot="navigation-row"]')).toHaveText([/Unarchived inbox session/])
})

test("Sessions shortcuts move through sessions in visible order", async ({ page }) => {
  await mockWorkspace(page, {
    name: "InboxShortcuts",
    sessions: [
      {
        id: "ses_keys_first",
        title: "First read session",
        time: { created: T0, updated: T0 + 3, idle: T0 + 3, viewed: T0 + 3 },
      },
      { id: "ses_keys_unread", title: "Unread session", time: { created: T0, updated: T0 + 2, idle: T0 + 2 } },
      {
        id: "ses_keys_second",
        title: "Second read session",
        time: { created: T0, updated: T0 + 1, idle: T0 + 1, viewed: T0 + 1 },
      },
      {
        id: "ses_keys_archived",
        title: "Archived session",
        time: { created: T0, updated: T0 + 4, idle: T0 + 4, viewed: T0 + 4, archived: T0 + 10 },
      },
    ],
    seed: { settings: { navigation: { mode: "sessions", show: "all", groupBy: "none" } }, tabs: [] },
  })
  await page.goto("/")

  const rows = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]')

  await expect(rows).toHaveText([/First read session/, /Unread session/, /Second read session/])

  await page.keyboard.press("ControlOrMeta+1")
  await expectPath(page, sessionHref("ses_keys_first"))

  await page.keyboard.press("Alt+ArrowDown")
  await expectPath(page, sessionHref("ses_keys_unread"))

  await page.keyboard.press("Alt+ArrowDown")
  await expectPath(page, sessionHref("ses_keys_second"))

  // Past the last visible row it wraps to the first.
  await page.keyboard.press("Alt+ArrowDown")
  await expectPath(page, sessionHref("ses_keys_first"))

  await page.keyboard.press("Shift+Alt+ArrowDown")
  await expectPath(page, sessionHref("ses_keys_unread"))

  await page.keyboard.press("ControlOrMeta+3")
  await expectPath(page, sessionHref("ses_keys_second"))

  await page.keyboard.press("Alt+ArrowUp")
  await expectPath(page, sessionHref("ses_keys_unread"))
})

test("deleting from Sessions closes its dialog at once and a slow delete leaves the next dialog open", async ({
  page,
}) => {
  await mockWorkspace(page, {
    name: "DeleteInbox",
    sessions: [
      { id: "ses_delete_kept", title: "Kept inbox session", time: { created: T0, updated: T0, idle: T0, viewed: T0 } },
      {
        id: "ses_delete_target",
        title: "Deleted inbox session",
        time: { created: T0, updated: T0 + 1, idle: T0 + 1, viewed: T0 + 1 },
      },
    ],
    seed: { settings: { navigation: { mode: "sessions" } }, tabs: [] },
  })
  const remove = await holdRoute(page, /\/api\/session\/ses_delete_target(\?|$)/, { method: "DELETE" })
  await page.goto("/")

  const rows = page.locator('[data-component="navigation-list"] [data-slot="navigation-row"]')
  await expect(rows).toHaveCount(2)
  await rows.filter({ hasText: "Deleted inbox session" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()

  const confirm = page.getByRole("dialog", { name: "Delete session" })
  await confirm.getByRole("button", { name: "Delete session", exact: true }).click()
  await remove.arrived
  await expect(confirm).toHaveCount(0)
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText("Kept inbox session")

  await rows.filter({ hasText: "Kept inbox session" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()
  await expect(confirm).toContainText("Kept inbox session")

  const removed = page.waitForResponse(
    (response) => response.request().method() === "DELETE" && response.url().includes("/api/session/ses_delete_target"),
  )

  remove.release()
  await removed
  await expect(confirm).toContainText("Kept inbox session")
  expect(remove.requests).toHaveLength(1)
})

test("Sessions moves a session to Needs you once auto-accept gives up on its permission", async ({ page }) => {
  const reply = await mockGaveUpPermission(page)
  await page.goto(sessionHref(a.id))

  const list = page.locator('[data-component="navigation-list"]')
  const row = list.locator('[data-slot="navigation-row"]').filter({ hasText: b.title })
  const needs = list.locator('[data-section="status:attention"] [data-slot="navigation-row"]')

  await reply.arrived
  await expect(row).toHaveAttribute("data-status", "working")
  await expect(needs).toHaveCount(0)

  reply.release()
  await expect(needs).toHaveCount(1)
  await expect(needs).toContainText(b.title)
  await expect(needs).toHaveAttribute("data-status", "approval")
  expect(reply.attempts()).toBe(3)
})

// Auto-accept is on and every reply to session B's permission fails. The first reply waits for `release()`; then it
// and both retries fail, and auto-accept gives up.
async function mockGaveUpPermission(page: Page) {
  const permissionID = "permission-gave-up"
  const released = Promise.withResolvers<void>()
  const arrived = Promise.withResolvers<void>()
  const attempts = { count: 0 }

  await mockWorkspace(page, {
    name: "GaveUp",
    sessions: [a, b],
    sessionPermissions: {
      [b.id]: [
        { id: permissionID, sessionID: b.id, action: "shell", resources: ["git status"], metadata: {}, save: [] },
      ],
    },
    seed: {
      settings: {
        navigation: { show: "all", groupBy: "status" },
        permissions: { autoApprove: true },
      },
    },
  })
  await page.route(new RegExp(`/api/session/${b.id}/permission/${permissionID}/reply(\\?|$)`), async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    attempts.count++
    arrived.resolve()

    if (attempts.count === 1) await released.promise
    await route.fulfill({ status: 500, json: { message: "Reply failed" } })
  })

  return {
    arrived: arrived.promise,
    release: () => released.resolve(),
    attempts: () => attempts.count,
  }
}

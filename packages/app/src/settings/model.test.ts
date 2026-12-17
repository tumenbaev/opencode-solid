import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { createRoot } from "solid-js"
import { timelinePresets } from "@opencode/session-ui/timeline/detail"
import { Persistence } from "@/runtime/persistence/schema"
import type { Platform } from "@/runtime/platform/platform"
import { flushPersisted } from "@/runtime/persistence/persist"
import { persisted } from "@/runtime/persistence/storage"
import { DEFAULT_NAVIGATION } from "@/shell/navigation/model"
import {
  settingsSchema,
  settingsPersistence,
  defaultSettings,
  monoDefault,
  monoFontFamily,
  sansDefault,
  sansFontFamily,
  terminalFontFamily,
} from "./model"
import { createNavigationSettings, resolveNavigation } from "./navigation-preferences"

const schema = Persistence.withInitial(settingsPersistence, defaultSettings)

const decode = Schema.decodeUnknownSync(schema)

const encode = Schema.encodeSync(schema)

describe("settings timeline detail migration", () => {
  test("migrates saved switches and round trips the current settings", () => {
    const settings = decode({
      general: { shellToolPartsExpanded: true, editToolPartsExpanded: false, showReasoningSummaries: true },
      appearance: { fontSize: 16 },
    })

    expect(settings.general.timelineDetail).toEqual({
      ...timelinePresets[2].value,
      shell: { placement: "separate", details: "expanded" },
      thinking: { placement: "separate", details: "expanded" },
    })
    expect(settings.appearance.fontSize).toBe(16)
    expect(decode(encode(settings))).toEqual(settings)
  })
})

describe("settings schema", () => {
  test("keeps the values plugins copy out once and discards retired preferences", () => {
    const settings = decode({
      general: {
        showStatus: true,
        showSearch: true,
        experimentalBrowser: false,
        showProjectIcon: true,
        focusRing: "muted",
        releaseNotes: false,
        mobileDiffWrap: false,
      },
      appearance: { showProjectName: true },
      sessionSummary: { projectExpanded: false, serverExpanded: true },
    })

    expect(settings.general.showSearch).toBe(true)
    expect(settings.general).not.toHaveProperty("showStatus")
    expect(settings.general).not.toHaveProperty("experimentalBrowser")
    expect(settings.general).not.toHaveProperty("showProjectIcon")
    expect(settings.general).not.toHaveProperty("focusRing")
    expect(settings.appearance).not.toHaveProperty("showProjectName")

    const copied = (value: typeof settings) => ({
      sessionSummary: value.sessionSummary,
      releaseNotes: value.general.releaseNotes,
      mobileDiffWrap: value.general.mobileDiffWrap,
    })

    expect(copied(decode(encode(settings)))).toEqual({
      sessionSummary: { projectExpanded: false, serverExpanded: true },
      releaseNotes: false,
      mobileDiffWrap: false,
    })
  })

  test("uses the supplied initial values independently of the current schema", () => {
    const initial = {
      ...defaultSettings,
      general: { ...defaultSettings.general, timelineDetail: timelinePresets[4].value, autoSave: false },
      appearance: { ...defaultSettings.appearance, fontSize: 20 },
    }

    const restore = Schema.decodeUnknownSync(Persistence.withInitial(settingsPersistence, initial))
    expect(restore({})).toEqual(initial)
    expect(restore({ general: { reasoningMode: "invalid", showReasoningSummaries: true } })).toEqual(initial)
    expect(restore({ general: { showReasoningSummaries: true } }).general.timelineDetail.thinking).toEqual({
      placement: "separate",
      details: "expanded",
    })
    expect(() => Schema.decodeUnknownSync(settingsSchema)({})).toThrow()
  })

  test("supplies the existing defaults for an empty document", () => {
    expect(decode({})).toEqual({
      general: {
        timelineDetail: timelinePresets[2].value,
        showCustomAgents: true,
        showTurnDiffs: false,
        backgroundActivity: "left",
        timelineWidth: "comfortable",
        foldUserMessages: false,
        wrapCodeBlocks: false,
        mobileTitlebarPosition: "top",
        immersiveReading: true,
        followUpBehavior: "steer",
      },
      appearance: {
        fontSize: 14,
        mono: "",
        sans: "",
        terminal: "",
        reduceMotion: "system",
      },
      keybinds: {},
      permissions: { autoApprove: false, autoApproveProjects: {} },
      workspaces: { defaultDestination: "last-used", lastUsed: {} },
      notifications: { agent: false, permissions: true, questions: true, errors: false },
      sounds: {
        agentEnabled: true,
        agent: "staplebops-01",
        permissionsEnabled: true,
        permissions: "staplebops-02",
        questionsEnabled: true,
        questions: "staplebops-05",
        errorsEnabled: true,
        errors: "nope-03",
        interfaceEnabled: true,
      },
    })
  })

  test("defaults immersive reading on for existing settings and preserves an explicit choice", () => {
    expect(decode({ general: { mobileTitlebarPosition: "bottom" } }).general.immersiveReading).toBe(true)
    const settings = decode({ general: { immersiveReading: false } })
    expect(decode(encode(settings)).general.immersiveReading).toBe(false)
  })

  test("ignores retired question preferences while preserving other settings", () => {
    const settings = decode({
      general: { questionComposer: false, questionSubmitKey: "mod+enter", autoSave: false },
    })
    expect(settings.general.autoSave).toBe(false)
    expect(settings.general).not.toHaveProperty("questionComposer")
    expect(settings.general).not.toHaveProperty("questionSubmitKey")
    expect(decode(encode(settings))).toEqual(settings)
  })

  test("defaults invalid preferences locally while retaining valid siblings", () => {
    const settings = decode({
      general: {
        showTerminal: true,
        autoSave: false,
        releaseNotes: undefined,
        reasoningMode: 3,
        followUpBehavior: "invalid",
        backgroundActivity: "invalid",
        timelineWidth: "invalid",
        sidebarOrganize: "off",
      },
      appearance: { fontSize: "large", mono: "Custom Mono", tabLayout: "vertical", showProjectName: true },
      permissions: { autoApprove: true, autoApproveProjects: { on: true, off: false, bad: "yes" } },
      workspaces: { defaultDestination: "new", lastUsed: { good: "workspace", bad: true } },
      keybinds: { good: "ctrl+k", bad: 3 },
      notifications: { agent: false, permissions: "yes", errors: true },
      sounds: { agent: "custom", agentEnabled: false, permissions: 3 },
    })

    expect(settings.general).toMatchObject({
      showTerminal: true,
      autoSave: false,
      timelineDetail: timelinePresets[2].value,
      followUpBehavior: "steer",
      backgroundActivity: "left",
      timelineWidth: "comfortable",
    })
    expect(settings.general.sidebarOrganize).toBeUndefined()
    expect(settings.appearance).toEqual({
      fontSize: 14,
      mono: "Custom Mono",
      sans: "",
      terminal: "",
      tabLayout: "vertical",
      reduceMotion: "system",
    })
    expect(settings.permissions).toEqual({ autoApprove: true, autoApproveProjects: { on: true, off: false } })
    expect(settings.workspaces).toEqual({ defaultDestination: "new", lastUsed: { good: "workspace" } })
    expect(settings.keybinds).toEqual({ good: "ctrl+k" })
    expect(settings.notifications).toEqual({ agent: false, permissions: true, questions: true, errors: true })
    expect(settings.sounds).toMatchObject({ agent: "custom", agentEnabled: false, permissions: "staplebops-02" })
    expect(decode(encode(settings))).toEqual(settings)
  })

  test.each([undefined, null, false, 7, "invalid", []].map((invalid) => [invalid]))(
    "defaults malformed sections without losing other sections: %j",
    (invalid) => {
      const defaults = decode({})
      expect(
        decode({
          general: invalid,
          appearance: { fontSize: 18 },
          keybinds: invalid,
          permissions: invalid,
          workspaces: invalid,
          notifications: invalid,
          sounds: invalid,
        }),
      ).toEqual({
        ...defaults,
        appearance: { ...defaults.appearance, fontSize: 18 },
      })
    },
  )

  test("does not silently repair invalid values during encoding", () => {
    expect(() =>
      Schema.encodeUnknownSync(settingsSchema)({ ...decode({}), appearance: { fontSize: "large" } }),
    ).toThrow()
  })
})

test("font defaults are Inter and OpenMono", () => {
  expect(sansDefault).toBe("Inter")
  expect(monoDefault).toBe("OpenMono")
})

test.each([
  { name: "sans", family: sansFontFamily, font: undefined, prefix: '"Inter", ' },
  { name: "sans", family: sansFontFamily, font: "", prefix: '"Inter", ' },
  { name: "sans", family: sansFontFamily, font: "   ", prefix: '"Inter", ' },
  { name: "sans", family: sansFontFamily, font: "Custom Sans", prefix: '"Custom Sans", "Inter", ' },
  { name: "mono", family: monoFontFamily, font: undefined, prefix: '"OpenMono", ' },
  { name: "mono", family: monoFontFamily, font: "", prefix: '"OpenMono", ' },
  { name: "mono", family: monoFontFamily, font: "   ", prefix: '"OpenMono", ' },
  { name: "mono", family: monoFontFamily, font: "Custom Mono", prefix: '"Custom Mono", "OpenMono", ' },
  { name: "terminal", family: terminalFontFamily, font: undefined, prefix: '"OpenMono", ' },
])("$name font family for $font starts with $prefix", ({ family, font, prefix }) => {
  expect(family(font)).toStartWith(prefix)
})

describe("Navigation settings", () => {
  test("drops invalid fields and keeps valid siblings", () => {
    const settings = decode({
      navigation: {
        enabled: true,
        seeded: "yes",
        mode: "tabs",
        groupBy: "month",
        show: "week",
        rowsPerGroup: "3",
        rowActions: ["pin", "bogus", "archive"],
        rowLayout: { line1: ["title", "bogus"], line2: [], hidden: [], forms: { branch: "icon", server: "name" } },
      },
    })

    expect(resolveNavigation(settings.navigation)).toEqual({
      ...DEFAULT_NAVIGATION,
      show: "week",
      rowActions: ["pin", "archive"],
      rowLayout: {
        line1: ["title"],
        line2: [],
        line3: [],
        hidden: ["time", "projectName", "branch", "worktree", "server", "subagents"],
        forms: { branch: "icon", worktree: "icon", server: "name", projectName: "name" },
      },
    })
    expect(settings.navigation).not.toHaveProperty("rowsPerGroup")
    expect(settings.navigation).not.toHaveProperty("seeded")
    expect(decode(encode(settings))).toEqual(settings)
  })

  test("reads the old 5, 10 and 30 counts as Last 7 days, and keeps custom days in range", () => {
    expect((["5", "10", "30"] as const).map((show) => resolveNavigation({ show }).show)).toEqual([
      "week",
      "week",
      "week",
    ])
    expect(resolveNavigation({ show: "custom", showDays: 3 })).toMatchObject({ show: "custom", showDays: 3 })
    expect(resolveNavigation({ showDays: 0 }).showDays).toBe(1)
    expect(resolveNavigation({ showDays: 9999 }).showDays).toBe(365)
    expect(resolveNavigation({}).showDays).toBe(14)
  })

  test("normalizes a stored row layout", () => {
    expect(
      resolveNavigation({
        rowLayout: {
          line1: ["time", "time"],
          line2: ["branch"],
          line3: [],
          hidden: ["title", "projectName", "worktree", "server", "subagents"],
          forms: { branch: "icon", server: "name" },
        },
      }).rowLayout,
    ).toEqual({
      line1: ["time", "title"],
      line2: ["branch"],
      line3: [],
      hidden: ["projectName", "worktree", "server", "subagents"],
      forms: { branch: "icon", worktree: "icon", server: "name", projectName: "name" },
    })
  })

  test("reads retired grouping choices as Project without losing other preferences", () => {
    for (const groupBy of ["manual", "none"] as const) {
      expect(
        resolveNavigation({ mode: "tabs", groupBy, show: "month", grouped: false, drawerGrouped: true }),
      ).toMatchObject({
        groupBy: "project",
        grouped: false,
        drawerGrouped: true,
        show: "month",
      })
    }
  })

  test("recognizes legacy layout-only profiles without exposing their retired fields", () => {
    const { navigation } = decode({ navigation: { mode: "tabs", tabPosition: "top" } })
    const resolved = resolveNavigation(navigation, { tabLayout: "inbox" })
    expect(resolved).toMatchObject({ groupBy: "project", rowDetails: "compact", archived: false })
    expect(resolved).not.toHaveProperty("mode")
    expect(resolved).not.toHaveProperty("tabPosition")
  })

  test("keeps row actions in their fixed order", () => {
    expect(resolveNavigation({ rowActions: ["archive", "pin", "markRead", "hideUntilReply"] }).rowActions).toEqual([
      "markRead",
      "hideUntilReply",
      "pin",
      "archive",
    ])
  })

  test.each([true, undefined])(
    "keeps explicit active settings ahead of the old sidebar layout (enabled: %j)",
    (enabled) => {
      const { navigation } = decode({
        navigation: { enabled, mode: "sessions", groupBy: "date", show: "custom", showDays: 4, rowActions: [] },
      })
      expect(resolveNavigation(navigation, { tabLayout: "inbox" })).toMatchObject({
        groupBy: "date",
        rowDetails: "compact",
        show: "custom",
        showDays: 4,
        rowActions: [],
        archived: false,
      })
    },
  )

  test("hydrates Customize from sidebar.view and keeps subsequent edits after reload", async () => {
    const saved = new Map([
      [
        "default:settings.v3",
        JSON.stringify({
          general: { sidebarOrganize: "customize" },
          appearance: { tabLayout: "vertical" },
          navigation: { enabled: false, seeded: true, mode: "tabs", tabPosition: "top", autoArchive: "7" },
        }),
      ],
    ])
    const sidebarView = Promise.withResolvers<string>()
    const platform: Platform = {
      platform: "desktop",
      windowID: "navigation-test",
      openExternal() {},
      async openDirectoryPickerDialog() {
        return null
      },
      async restart() {},
      async notify() {},
      storage: (name = "default") => ({
        async getItem(key) {
          if (name === "opencode.global.dat" && key === "sidebar.view") return sidebarView.promise

          return saved.get(`${name}:${key}`) ?? null
        },
        async setItem(key, value) {
          saved.set(`${name}:${key}`, value)
        },
        async removeItem(key) {
          saved.delete(`${name}:${key}`)
        },
      }),
    }
    const mount = () =>
      createRoot((dispose) => {
        const state = persisted("settings.v3", settingsPersistence, defaultSettings, platform)

        return { ...createNavigationSettings(state, platform), settingsReady: state[3].promise, dispose }
      })

    const first = mount()
    try {
      await first.settingsReady
      expect(first.ready()).toBe(false)
      sidebarView.resolve(JSON.stringify({ grouping: "server", show: { subagents: true } }))
      await first.ready.promise
      expect(first.get()).toMatchObject({
        groupBy: "server",
        subagents: true,
        autoArchive: "never",
      })
      expect(first.get()).not.toHaveProperty("seeded")
      first.set({ rowActions: [] })
      first.set({ grouped: false, drawerGrouped: true })
      flushPersisted()
      const raw = saved.get("default:settings.v3")
      expect(raw).toBeDefined()
      const profile = decode(JSON.parse(raw!)).navigation
      expect(profile).not.toHaveProperty("enabled")
      expect(profile).not.toHaveProperty("mode")
      expect(profile).not.toHaveProperty("tabPosition")
      expect(profile?.seeded).toBe(true)
    } finally {
      first.dispose()
    }

    const reloaded = mount()
    try {
      await reloaded.ready.promise
      expect(reloaded.get()).toMatchObject({
        groupBy: "server",
        grouped: false,
        drawerGrouped: true,
        subagents: true,
        rowActions: [],
        autoArchive: "never",
      })
    } finally {
      reloaded.dispose()
    }
  })
})

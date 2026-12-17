import { expect, test } from "bun:test"
import type { NavigationSettings } from "./model"
import { seedNavigation, type LegacyNavigation } from "./seed"

test.each<[string, LegacyNavigation, Partial<NavigationSettings>]>([
  [
    "no stored layout",
    {},
    {
      mode: "tabs",
      tabPosition: "top",
      groupBy: "none",
      rowDetails: "compact",
      show: "all",
      rowActions: ["pin"],
      autoArchive: "never",
    },
  ],
  [
    "top tabs ignore a vertical sidebar choice",
    { tabLayout: "horizontal", sidebarOrganize: "recent" },
    { mode: "tabs", tabPosition: "top" },
  ],
  ["side tabs", { tabLayout: "vertical" }, { mode: "tabs", tabPosition: "side" }],
  [
    "Inbox",
    { tabLayout: "inbox", sidebarOrganize: "customize" },
    {
      mode: "sessions",
      groupBy: "status",
      rowDetails: "detailed",
      show: "week",
      archived: true,
      runningAtBottom: true,
      rowActions: ["archive"],
    },
  ],
  [
    "Recent",
    { tabLayout: "vertical", sidebarOrganize: "recent" },
    { mode: "sessions", groupBy: "none", show: "week", rowActions: [] },
  ],
  [
    "Customize with no saved view",
    { tabLayout: "vertical", sidebarOrganize: "customize" },
    { mode: "sessions", groupBy: "project", subagents: false },
  ],
  [
    "Customize by server with subagents",
    {
      tabLayout: "vertical",
      sidebarOrganize: "customize",
      customize: { grouping: "server", show: { subagents: true } },
    },
    { mode: "sessions", groupBy: "server", subagents: true },
  ],
  [
    "Customize by server and project",
    { tabLayout: "vertical", sidebarOrganize: "customize", customize: { grouping: "server-project" } },
    { mode: "sessions", groupBy: "project" },
  ],
  [
    "Customize without groups",
    { tabLayout: "vertical", sidebarOrganize: "customize", customize: { grouping: "none" } },
    { mode: "sessions", groupBy: "none" },
  ],
  [
    "retired Projects without a prototype choice",
    { tabLayout: "vertical", sidebarOrganize: "projects" },
    { mode: "sessions", groupBy: "project" },
  ],
  [
    "Consolidated tabs at the side",
    { tabLayout: "vertical", sidebarOrganize: "consolidated", prototypeNavigation: "tabs" },
    { mode: "tabs", tabPosition: "side" },
  ],
  [
    "Consolidated tabs at the top",
    { sidebarOrganize: "consolidated", prototypeNavigation: "tabs", tabLayout: "horizontal" },
    { mode: "tabs", tabPosition: "top" },
  ],
  [
    "Consolidated list overrides the top position for tabs",
    {
      sidebarOrganize: "consolidated",
      tabLayout: "horizontal",
      prototypeNavigation: "list",
      prototypeGrouping: "server",
    },
    { mode: "sessions", tabPosition: "top", groupBy: "server", show: "week" },
  ],
])("derives a layout from %s", (_, input, expected) => {
  expect(seedNavigation(input)).toMatchObject(expected)
})

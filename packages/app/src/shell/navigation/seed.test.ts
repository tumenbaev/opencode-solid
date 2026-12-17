import { expect, test } from "bun:test"
import type { NavigationSettings } from "./model"
import { seedNavigation, type LegacyNavigation } from "./seed"

test.each<[string, LegacyNavigation, Partial<NavigationSettings>]>([
  [
    "no stored layout",
    {},
    {
      groupBy: "project",
      grouped: true,
      drawerGrouped: false,
      rowDetails: "compact",
      show: "all",
      rowActions: ["pin"],
      autoArchive: "never",
    },
  ],
  [
    "top tabs ignore a vertical sidebar choice",
    { tabLayout: "horizontal", sidebarOrganize: "recent" },
    { groupBy: "project" },
  ],
  ["side tabs", { tabLayout: "vertical" }, { groupBy: "project" }],
  [
    "Inbox",
    { tabLayout: "inbox", sidebarOrganize: "customize" },
    {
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
    { groupBy: "project", show: "week", rowActions: [] },
  ],
  [
    "Customize with no saved view",
    { tabLayout: "vertical", sidebarOrganize: "customize" },
    { groupBy: "project", subagents: false },
  ],
  [
    "Customize by server with subagents",
    {
      tabLayout: "vertical",
      sidebarOrganize: "customize",
      customize: { grouping: "server", show: { subagents: true } },
    },
    { groupBy: "server", subagents: true },
  ],
  [
    "Customize by server and project",
    { tabLayout: "vertical", sidebarOrganize: "customize", customize: { grouping: "server-project" } },
    { groupBy: "project" },
  ],
  [
    "Customize without groups",
    { tabLayout: "vertical", sidebarOrganize: "customize", customize: { grouping: "none" } },
    { groupBy: "project" },
  ],
  [
    "retired Projects without a prototype choice",
    { tabLayout: "vertical", sidebarOrganize: "projects" },
    { groupBy: "project" },
  ],
  [
    "Consolidated tabs at the side",
    { tabLayout: "vertical", sidebarOrganize: "consolidated", prototypeNavigation: "tabs" },
    { groupBy: "project" },
  ],
  [
    "Consolidated tabs at the top",
    { sidebarOrganize: "consolidated", prototypeNavigation: "tabs", tabLayout: "horizontal" },
    { groupBy: "project" },
  ],
  [
    "Consolidated list overrides the top position for tabs",
    {
      sidebarOrganize: "consolidated",
      tabLayout: "horizontal",
      prototypeNavigation: "list",
      prototypeGrouping: "server",
    },
    { groupBy: "server", show: "week" },
  ],
])("derives a layout from %s", (_, input, expected) => {
  expect(seedNavigation(input)).toMatchObject(expected)
})

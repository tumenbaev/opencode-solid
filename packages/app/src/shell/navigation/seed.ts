import { DEFAULT_NAVIGATION, type NavigationSettings } from "./model"

export type LegacyNavigation = {
  tabLayout?: "horizontal" | "vertical" | "inbox"
  sidebarOrganize?: "list" | "projects" | "customize" | "recent" | "consolidated"
  prototypeNavigation?: "tabs" | "list"
  prototypeGrouping?: "none" | "project" | "server"
  customize?: {
    grouping?: "none" | "project" | "server-project" | "server"
    show?: { subagents?: boolean }
  }
}

/** Whether the legacy layout uses the Customize preferences in the separate `sidebar.view` store. */
export function usesCustomSidebar(input: LegacyNavigation) {
  return (
    input.tabLayout === "vertical" &&
    (input.sidebarOrganize === "customize" ||
      (input.sidebarOrganize === "projects" && input.prototypeNavigation === undefined))
  )
}

/** Closest layout for a profile that did not use the navigation experiment. */
export function seedNavigation(input: LegacyNavigation): NavigationSettings {
  const defaults = DEFAULT_NAVIGATION

  // Consolidated's List was independent of tab placement. Retired Projects could also use this prototype.
  if (input.sidebarOrganize === "consolidated" || (input.sidebarOrganize === "projects" && input.prototypeNavigation)) {
    return input.prototypeNavigation === "list"
      ? {
          ...defaults,
          groupBy: input.prototypeGrouping === "server" ? "server" : "project",
          show: "week",
        }
      : defaults
  }

  if (input.tabLayout === "inbox") {
    return {
      ...defaults,
      groupBy: "status",
      rowDetails: "detailed",
      show: "week",
      archived: true,
      runningAtBottom: true,
      rowActions: ["archive"],
    }
  }

  if (!input.tabLayout || input.tabLayout === "horizontal") return defaults

  if (input.sidebarOrganize === "recent") return { ...defaults, show: "week", rowActions: [] }

  if (usesCustomSidebar(input)) {
    const { grouping, show } = input.customize ?? {}

    // Project sections already belong to their server, so this also preserves the projects in Server → Project.
    return {
      ...defaults,
      groupBy: grouping === "server" ? "server" : "project",
      subagents: show?.subagents ?? false,
    }
  }

  return defaults
}

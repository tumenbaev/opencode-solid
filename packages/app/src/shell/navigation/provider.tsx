import { type ParentProps } from "solid-js"
import { createSimpleContext } from "@opencode/ui/context"
import { PinsProvider } from "@/shell/titlebar/pinned-area"
import { createRouteTabSync } from "@/shell/titlebar/route-sync"
import { createNavigationGroups } from "./groups"
import { createNavigationMigration } from "./legacy"
import { createNavigationGroupsPrune, createNavigationWindow } from "./sidebar"

// The sidebar, Home and the drawer share one index, migration and auto-archive owner.
const { provider: SessionsProvider, use: useNavigation } = createSimpleContext({
  name: "Navigation",
  gate: false,
  init: (props: { route: ReturnType<typeof createRouteTabSync> }) => {
    const groups = createNavigationGroups()
    const migrated = createNavigationMigration(groups)
    createNavigationGroupsPrune(groups)
    return { route: props.route, navigation: createNavigationWindow(groups, migrated) }
  },
})

export { useNavigation }

export function NavigationProvider(props: ParentProps) {
  const route = createRouteTabSync()
  return (
    <PinsProvider currentTab={route.currentTab}>
      <SessionsProvider route={route}>{props.children}</SessionsProvider>
    </PinsProvider>
  )
}

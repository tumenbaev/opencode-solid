import { ScrollView } from "@opencode/ui/scroll-view"
import { createMediaQuery } from "@solid-primitives/media"
import { createMobile } from "@/runtime/platform/layout"
import { useLocation, useNavigate } from "@solidjs/router"
import { createMemo, onCleanup, onMount, Show } from "solid-js"
import { useLayout } from "@/shell/state/layout"
import { useSettings } from "@/settings/model"
import { useProjectNavigation } from "@/shell/project-navigation"
import { parentsOf } from "@/shell/routes/history-machine"
import { createProviderTip, ProviderTip } from "@/providers/connect/tip"
import { ServerProvider } from "@/runtime/server/current"
import { useServers } from "@/runtime/server/registry"
import { ProjectLanding } from "./projects/landing"
import { createHomeController } from "./model"
import { createHomeProjectsController } from "./projects/controller"
import { HomeUtilityNav } from "./projects/view"
import { HomeProjects } from "./projects/region"
import { createHomeScrollController } from "./scroll"
import { createHomeSessionSearchController } from "./sessions/search"
import { createHomeSessionsController } from "./sessions/controller"
import { HomeSessions } from "./sessions/region"

export function Home() {
  const settings = useSettings()

  const projectNavigation = useProjectNavigation()
  const location = useLocation()

  return (
    <Show when={settings.ready()}>
      {/* The desktop project landing restores a tab only on launch, never on Back to Home. */}
      <Show when={projectNavigation() && !parentsOf(location.state)} fallback={<HomeOverview />}>
        <ProjectLanding />
      </Show>
    </Show>
  )
}

function HomeOverview() {
  const layout = useLayout()
  const settings = useSettings()

  const home = createHomeController()
  const navigate = useNavigate()

  const projects = createHomeProjectsController(home, {
    automations: { open: () => navigate("/automations") },
  })

  const selection = home.selection.value()
  const saved = layout.home.overview.get()
  const restore = saved?.server === selection.server && saved?.directory === selection.directory ? saved : undefined
  let scrollTop = restore?.scroll ?? 0

  const sessions = createHomeSessionsController(home)
  const search = createHomeSessionSearchController(home, sessions, settings.appearance.homeSearch)

  if (restore && settings.appearance.homeSearch()) search.query.input(restore.search)

  // Registered last so this runs before the controllers dispose their state.
  onCleanup(() => {
    layout.home.overview.set({
      ...home.selection.value(),
      search: settings.appearance.homeSearch() ? search.query.value() : "",
      scroll: scrollTop,
    })
  })

  onMount(() => {
    // Without a search dialog, Home's search field starts focused.
    if (layout.home.searchFocus.take() || settings.appearance.homeSearch()) search.query.focus({ preventScroll: true })
  })

  return (
    <HomeView
      projects={projects}
      sessions={sessions}
      search={search}
      searchInline={settings.appearance.homeSearch()}
      initialScroll={scrollTop}
      onScroll={(value) => (scrollTop = value)}
      // The sidebar already lists sessions in side tabs, List and Sessions, so Home drops its project column and picks
      // the project from the search field instead. Top tabs have no sidebar and keep Home's column.
      projectScope={settings.appearance.homeSearch() && settings.appearance.tabLayout() === "vertical"}
      providerTip
    />
  )
}

export function HomeView(props: {
  projects: ReturnType<typeof createHomeProjectsController>
  sessions: ReturnType<typeof createHomeSessionsController>
  search: ReturnType<typeof createHomeSessionSearchController>
  /** The navigation prototype's project picker, at the end of the search field in place of the projects column. */
  projectScope?: boolean
  /** Search filters the list in place rather than opening a results panel. */
  searchInline?: boolean
  providerTip?: boolean
  initialScroll?: number
  onScroll?: (value: number) => void
}) {
  const mobile = createMobile()
  // Between md and lg the projects column has no room beside the sessions, so the picker moves into the search field.
  const compact = createMediaQuery("(max-width: 1023px)")
  const scoped = () => props.projectScope || (!mobile() && compact())

  const scroll = createHomeScrollController(props.search.result.groups)
  let viewport: HTMLDivElement | undefined

  onMount(() => {
    if (viewport && props.initialScroll) viewport.scrollTop = props.initialScroll
  })

  return (
    <div
      data-slot="home-panel"
      class={`
        mx-[var(--shell-inline-inset,8px)] mb-[var(--shell-bottom-inset,8px)] mt-[var(--shell-top-inset,8px)] flex min-h-0 flex-1 flex-col self-stretch overflow-hidden rounded-[10px]
        bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]
      `}
    >
      <Show when={mobile() && !props.projectScope}>
        <div class="relative z-40 -mb-3 shrink-0 px-3 pt-3">
          <HomeProjects projects={props.projects} scroll={scroll} dropdown />
        </div>
      </Show>
      <div class="relative flex min-h-0 flex-1 flex-col">
        <ScrollView
          class="isolate min-h-0 flex-1 [container-type:size]"
          thumbContainer={scroll.viewport.thumbTrack()}
          thumbHoverTarget={scroll.viewport.hoverTarget()}
          viewportRef={(element) => {
            viewport = element
            scroll.viewport.setViewport(element)
          }}
          onScroll={(event) => {
            const top = event.currentTarget.scrollTop
            scroll.viewport.update(top)
            props.onScroll?.(top)
          }}
        >
          <div
            class={
              scoped()
                ? "mx-auto grid min-h-full w-full max-w-[768px] grid-rows-[minmax(0,1fr)] px-3 lg:px-6"
                : `
            mx-auto grid min-h-full w-full max-w-[1056px] grid-rows-[auto_minmax(0,1fr)] gap-4 px-3
            max-md:grid-rows-[minmax(0,1fr)] lg:grid-cols-[256px_minmax(0,720px)] lg:grid-rows-1 lg:gap-8 lg:px-6
          `
            }
          >
            <Show when={!mobile() && !scoped()}>
              <HomeProjects projects={props.projects} scroll={scroll} />
            </Show>
            <HomeSessions
              sessions={props.sessions}
              search={props.search}
              scroll={scroll}
              searchScope={
                scoped() ? (
                  <HomeProjects
                    projects={props.projects}
                    dropdown
                    scope
                    // A pick from the column clears the search by pressing outside it, but this picker is inside the
                    // field. Inline search filters the list in place, so the query carries over to the new project.
                    onPick={props.searchInline ? undefined : props.search.query.close}
                  />
                ) : undefined
              }
              searchInline={props.searchInline}
            />
          </div>
        </ScrollView>
        <Show when={props.providerTip}>
          <HomeProviderTip />
        </Show>
      </div>
      <div class="hidden shrink-0 px-3 py-2 md:block lg:hidden" classList={{ "!hidden": props.projectScope }}>
        <HomeUtilityNav
          class="flex"
          onOpenSettings={props.projects.utility.settings}
          onOpenHelp={props.projects.utility.help}
          automations={props.projects.utility.automations}
          language={props.projects.copy.language}
        />
      </div>
    </div>
  )
}

// Home sits outside any server's context, so the tip reads the current server's default Location.
function HomeProviderTip() {
  const servers = useServers()
  const server = createMemo(() => servers.list.find(servers.current))

  return (
    <Show when={server()} keyed>
      {(conn) => (
        <ServerProvider conn={conn}>
          <HomeProviderTipContent />
        </ServerProvider>
      )}
    </Show>
  )
}

function HomeProviderTipContent() {
  const tip = createProviderTip(() => undefined)

  return (
    <>
      <div
        aria-hidden="true"
        data-visible={tip.visible()}
        class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-v2-background-bg-base from-40% to-transparent opacity-0 transition-opacity duration-[250ms] ease-[cubic-bezier(0.215,0.61,0.355,1)] data-[visible=true]:opacity-100 motion-reduce:transition-none"
      />
      <ProviderTip tip={tip} />
    </>
  )
}

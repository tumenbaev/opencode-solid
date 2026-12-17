import { createContext, lazy, onCleanup, Show, Suspense, useContext, type ParentProps } from "solid-js"
import { builtins } from "./builtins"
import { PluginHostProvider, usePluginHost } from "./host"
import { createPluginAttachment, createHostApis, PluginAttachmentProvider, type HostApis } from "./host-apis"
import { PluginCommands } from "./commands"
import { PluginStyles, PluginThemes } from "./render"
import { PluginServersProvider } from "./servers"

const HostApisContext = createContext<HostApis>()

const PluginHotReload = import.meta.env.DEV ? lazy(() => import("./hmr")) : undefined

export function useHostApis() {
  const value = useContext(HostApisContext)

  if (!value) throw new Error("Host APIs are unavailable")

  return value
}

/** Mounts the plugin host for the window. Lives above the app interface so plugins can contribute servers. */
export function PluginRoot(props: ParentProps) {
  const apis = createHostApis()
  const builtinIds = new Set(builtins.map((builtin) => builtin.id))

  return (
    <HostApisContext.Provider value={apis}>
      <PluginHostProvider
        definitions={() => builtins}
        builtins={builtinIds}
        servers
        apis={apis.apis}
        whenMounted={apis.whenMounted}
      >
        <PluginStyles />
        <PluginThemes />
        {PluginHotReload && (
          <Suspense>
            <PluginHotReload />
          </Suspense>
        )}
        <PluginServersProvider>{props.children}</PluginServersProvider>
      </PluginHostProvider>
    </HostApisContext.Provider>
  )
}

/** Attaches the session and layout HostApis and publishes plugin commands. Renders once plugins are active. */
export function PluginAttachment(props: ParentProps) {
  const host = usePluginHost()
  const attachment = createPluginAttachment(useHostApis())

  return (
    <PluginAttachmentProvider value={attachment}>
      <PluginCommands />
      <Show when={host.ready()}>
        <MountedInterface attach={attachment.attach} />
        {props.children}
      </Show>
    </PluginAttachmentProvider>
  )
}

/**
 * The app interface as the HostApis see it, mounted as the routes first render and not before: writes and dialogs made
 * while plugins set up wait until then.
 */
function MountedInterface(props: { attach: () => () => void }) {
  onCleanup(props.attach())

  return null
}

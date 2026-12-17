import type { PluginInfo } from "@opencode/client"
import { createMemo, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { pluginLabel } from "@/providers/catalog/plugin"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsList } from "@/settings/list"
import type { PluginUpdateView } from "@/settings/providers/plugin-update-machine"
import "@/settings/settings.css"

/** Update controls for the listed plugins' packages; without them the rows offer no update. */
export type ExtensionPluginUpdates = {
  readonly view: (source: Extract<PluginInfo["source"], { type: "package" }>) => PluginUpdateView
  readonly update: (target: string) => void
}

export function ExtensionPlugins(props: { plugins: readonly PluginInfo[]; updates?: ExtensionPluginUpdates }) {
  const listed = () => props.plugins.filter((plugin) => plugin.source.type !== "builtin")

  return (
    <SettingsList variant="catalog">
      <For each={listed()}>
        {(plugin) => (
          <div class="settings-extension-row">
            <div class="settings-extension-lead">
              <Icon name="cube" class="text-v2-icon-icon-muted shrink-0" />
              <span class="settings-extension-name truncate">{pluginLabel(plugin)}</span>
            </div>
            <PluginUpdateButton plugin={plugin} updates={props.updates} />
          </div>
        )}
      </For>
    </SettingsList>
  )
}

/** Update for a package plugin with a newer version, or the update in progress; nothing otherwise. */
function PluginUpdateButton(props: { plugin: PluginInfo; updates?: ExtensionPluginUpdates }) {
  const language = useLanguage()

  const view = createMemo(() => {
    const source = props.plugin.source

    if (source.type !== "package" || !props.updates) return undefined

    const current = props.updates.view(source)

    return current.outdated || current.updating ? { ...current, target: source.target } : undefined
  })

  return (
    <Show when={view()}>
      {(current) => (
        <Button
          size="small"
          variant="ghost"
          class="shrink-0 whitespace-nowrap"
          disabled={current().updating}
          aria-busy={current().updating}
          aria-label={language.t("settings.plugins.update.label", { name: pluginLabel(props.plugin) })}
          onClick={() => props.updates?.update(current().target)}
        >
          {language.t(current().updating ? "settings.plugins.updating" : "settings.plugins.update")}
        </Button>
      )}
    </Show>
  )
}

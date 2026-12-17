import { Show, type Component } from "solid-js"
import { Switch } from "@opencode/ui/switch"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { SettingsList } from "@/settings/list"
import { useSettings } from "@/settings/model"
import { SettingsRow } from "@/settings/row"
import { createMcpAppsController } from "./mcp-apps"
import "@/settings/settings.css"

export const experimentalSettingsAvailable = true

export const SettingsExperimental: Component = () => {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()
  const mcpApps = createMcpAppsController()

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.experimental")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">
              {language.t("settings.experimental.description")}
            </span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <div class="settings-section">
          <SettingsList>
            <SettingsRow
              title={language.t("settings.experimental.row.modelPresets.title")}
              description={language.t("settings.experimental.row.modelPresets.description")}
            >
              <div data-action="settings-model-presets">
                <Switch
                  checked={settings.general.modelPresets() !== "off"}
                  onChange={(checked) => settings.general.setModelPresets(checked ? "group" : "off")}
                  hideLabel
                >
                  {language.t("settings.experimental.row.modelPresets.title")}
                </Switch>
              </div>
            </SettingsRow>
            <SettingsRow
              title={language.t("settings.experimental.row.newCodeModeTimeline.title")}
              description={language.t("settings.experimental.row.flattenCodeMode.description")}
            >
              <div data-action="settings-new-code-mode-timeline">
                <Switch
                  checked={settings.general.newCodeModeTimeline()}
                  onChange={(checked) => settings.general.setNewCodeModeTimeline(checked)}
                  hideLabel
                >
                  {language.t("settings.experimental.row.newCodeModeTimeline.title")}
                </Switch>
              </div>
            </SettingsRow>
            <SettingsRow
              title={language.t("settings.experimental.row.transcriptMedia.title")}
              description={language.t("settings.experimental.row.transcriptMedia.description")}
            >
              <div data-action="settings-transcript-media">
                <Switch
                  checked={settings.general.transcriptMedia()}
                  onChange={(checked) => settings.general.setTranscriptMedia(checked)}
                  hideLabel
                >
                  {language.t("settings.experimental.row.transcriptMedia.title")}
                </Switch>
              </div>
            </SettingsRow>
            <SettingsRow
              title={language.t("settings.experimental.row.questionComposer.title")}
              description={language.t("settings.experimental.row.questionComposer.description")}
            >
              <div data-action="settings-question-composer">
                <Switch
                  checked={settings.general.questionComposer()}
                  onChange={(checked) => settings.general.setQuestionComposer(checked)}
                  hideLabel
                >
                  {language.t("settings.experimental.row.questionComposer.title")}
                </Switch>
              </div>
            </SettingsRow>
            <Show when={platform.platform === "desktop" && mcpApps.available()}>
              <SettingsRow
                title={language.t("settings.experimental.row.mcpApps.title")}
                description={language.t("settings.experimental.row.mcpApps.description")}
              >
                <div data-action="settings-mcp-apps">
                  <Switch checked={mcpApps.enabled()} onChange={mcpApps.set} hideLabel>
                    {language.t("settings.experimental.row.mcpApps.title")}
                  </Switch>
                </div>
              </SettingsRow>
            </Show>
            <SettingsRow
              title={language.t("settings.experimental.row.modelRoles.title")}
              description={language.t("settings.experimental.row.modelRoles.description")}
            >
              <div data-action="settings-model-roles">
                <Switch
                  checked={settings.general.modelRoles()}
                  onChange={(checked) => settings.general.setModelRoles(checked)}
                  hideLabel
                >
                  {language.t("settings.experimental.row.modelRoles.title")}
                </Switch>
              </div>
            </SettingsRow>
          </SettingsList>
        </div>
      </div>
    </>
  )
}

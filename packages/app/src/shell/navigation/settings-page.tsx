import { For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Menu } from "@opencode/ui/menu"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsList } from "@/settings/list"
import { useSettings } from "@/settings/model"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"
import {
  AUTO_ARCHIVES,
  DEFAULT_CUSTOM_LAYOUT,
  GROUP_BYS,
  ROW_ACTIONS,
  ROW_DETAILS,
  SHOW_DAYS,
  SHOW_WINDOWS,
} from "./model"
import { NavigationLayoutDialog } from "./layout-editor"
import { toggleRowAction } from "./row-actions"

/** Settings → Preferences → Navigation. */
export function NavigationSettingsSection() {
  const language = useLanguage()

  const settings = useSettings()

  const navigation = () => settings.navigation.get()

  const dialog = useDialog()

  // Custom takes effect when the dialog's Done saves a layout, so cancelling keeps the previous Row details.
  const editLayout = () =>
    dialog.show(() => (
      <NavigationLayoutDialog
        layout={navigation().rowLayout ?? DEFAULT_CUSTOM_LAYOUT}
        onSave={(rowLayout) => settings.navigation.set({ rowDetails: "custom", rowLayout })}
      />
    ))

  return (
    <section class="settings-section" aria-label={language.t("navigation.page.title")}>
      <h3 class="settings-section-title">{language.t("navigation.page.title")}</h3>
      <Show when={settings.ready()}>
        <SettingsList>
          <SettingsRow
            title={language.t("navigation.setting.groupBy.title")}
            description={language.t("navigation.setting.groupBy.description")}
          >
            <Select
              data-action="settings-navigation-group-by"
              options={GROUP_BYS.filter((value) => value !== "none")}
              current={navigation().groupBy}
              label={(value) => language.t(`navigation.setting.groupBy.${value}`)}
              onSelect={(value) => value && settings.navigation.set({ groupBy: value })}
              placement="bottom-end"
              gutter={6}
            />
          </SettingsRow>
          <SettingsRow
            title={language.t("navigation.setting.rowDetails.title")}
            description={language.t("navigation.setting.rowDetails.description")}
          >
            <div class="flex items-center gap-1">
              <Show when={navigation().rowDetails === "custom"}>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  data-action="settings-navigation-edit-layout"
                  onClick={editLayout}
                >
                  {language.t("navigation.setting.rowDetails.edit")}
                </Button>
              </Show>
              <Select
                data-action="settings-navigation-row-details"
                options={[...ROW_DETAILS]}
                current={navigation().rowDetails}
                label={(value) => language.t(`navigation.setting.rowDetails.${value}`)}
                onSelect={(value) => {
                  if (value === "custom") return editLayout()

                  if (value) settings.navigation.set({ rowDetails: value })
                }}
                placement="bottom-end"
                gutter={6}
              />
            </div>
          </SettingsRow>
          <SessionListRows />
        </SettingsList>
      </Show>
    </section>
  )
}

const TOGGLES = ["subagents", "archived", "runningAtBottom"] as const

/** Sessions to show, Row actions, the list toggles and Auto-archive (Sessions only). */
function SessionListRows() {
  const language = useLanguage()

  const settings = useSettings()

  const navigation = () => settings.navigation.get()

  return (
    <>
      <SettingsRow
        title={language.t("navigation.setting.show.title")}
        description={language.t("navigation.setting.show.description")}
      >
        <div class="flex items-center gap-2">
          <Show when={navigation().show === "custom"}>
            <TextInput
              data-action="settings-navigation-show-days"
              inputMode="numeric"
              numeric
              maxLength={3}
              appearance="small"
              class="!w-24 shrink-0"
              trailing={<span class="text-v2-text-text-faint">{language.t("navigation.setting.show.days.unit")}</span>}
              aria-label={language.t("navigation.setting.show.days.title")}
              value={navigation().showDays}
              onChange={(event) => {
                const days = Number.parseInt(event.currentTarget.value, 10)

                // Anything that isn't a whole number goes back to the saved value; others clamp to the range.
                if (Number.isFinite(days))
                  settings.navigation.set({ showDays: Math.min(SHOW_DAYS.max, Math.max(SHOW_DAYS.min, days)) })
                event.currentTarget.value = String(navigation().showDays)
              }}
            />
          </Show>
          <Select
            data-action="settings-navigation-show"
            options={[...SHOW_WINDOWS]}
            current={navigation().show}
            label={(value) => language.t(`navigation.setting.show.${value}`)}
            onSelect={(value) => value && settings.navigation.set({ show: value })}
            placement="bottom-end"
            gutter={6}
          />
        </div>
      </SettingsRow>
      <SettingsRow
        title={language.t("navigation.setting.rowActions.title")}
        description={language.t("navigation.setting.rowActions.description")}
      >
        <RowActionsPicker />
      </SettingsRow>
      <For each={TOGGLES}>
        {(key) => (
          <SettingsRow
            title={language.t(`navigation.setting.${key}.title`)}
            description={language.t(`navigation.setting.${key}.description`)}
          >
            <div data-action={`settings-navigation-${key}`}>
              <Switch
                checked={navigation()[key]}
                onChange={(value) => settings.navigation.set({ [key]: value })}
                hideLabel
              >
                {language.t(`navigation.setting.${key}.title`)}
              </Switch>
            </div>
          </SettingsRow>
        )}
      </For>
      <SettingsRow
        title={language.t("navigation.setting.autoArchive.title")}
        description={language.t("navigation.setting.autoArchive.description")}
      >
        <Select
          data-action="settings-navigation-auto-archive"
          options={[...AUTO_ARCHIVES]}
          current={navigation().autoArchive}
          label={(value) => language.t(`navigation.setting.autoArchive.${value}`)}
          onSelect={(value) => value && settings.navigation.set({ autoArchive: value })}
          placement="bottom-end"
          gutter={6}
        />
      </SettingsRow>
    </>
  )
}

/** Row actions as a multi-select: the settings select's trigger over checkboxes, in fixed order. */
function RowActionsPicker() {
  const language = useLanguage()

  const settings = useSettings()

  const list = () => settings.navigation.get().rowActions

  const value = () =>
    list().length === 0
      ? language.t("navigation.setting.rowActions.none")
      : list()
          .map((action) => language.t(`navigation.rowAction.${action}`))
          .join(", ")

  return (
    <Menu gutter={6} modal={false} placement="bottom-end">
      <Menu.Trigger
        as="button"
        type="button"
        data-action="settings-navigation-row-actions"
        data-component="select-v2"
        data-appearance="inline"
        aria-label={language.t("navigation.setting.rowActions.title")}
      >
        <div data-slot="select-v2-value">
          <span data-slot="select-v2-value-text">{value()}</span>
        </div>
        <span data-slot="select-v2-chevron" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M11 9.5L8 6.5L5 9.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content data-slot="navigation-row-actions-menu" class="min-w-[180px]">
          <For each={ROW_ACTIONS}>
            {(action) => (
              <Menu.CheckboxItem
                data-action={`settings-navigation-row-action-${action}`}
                closeOnSelect={false}
                checked={list().includes(action)}
                onChange={(on) => settings.navigation.set({ rowActions: toggleRowAction(list(), action, on) })}
              >
                {language.t(`navigation.rowAction.${action}`)}
              </Menu.CheckboxItem>
            )}
          </For>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}

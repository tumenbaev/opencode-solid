import { For, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import "./interface-mode.css"

// A window that shows only its navigation: tabs across the top or down the side, or sessions grouped under headings.
export function ModeSketch(props: { mode: "top" | "side" | "list" }) {
  return (
    <span data-slot="navigation-mode-sketch" data-mode={props.mode} aria-hidden="true">
      <Show
        when={props.mode === "top"}
        fallback={
          <span data-slot="sketch-list">
            <Show
              when={props.mode === "list"}
              fallback={
                <For each={[0, 1, 2, 3, 4]}>
                  {(index) => <span data-slot="sketch-row" data-active={index === 1 ? "" : undefined} />}
                </For>
              }
            >
              <For each={["heading", "session", "session", "heading", "session", "session"]}>
                {(row) => (
                  <Show when={row !== "heading"} fallback={<span data-slot="sketch-heading" />}>
                    <span data-slot="sketch-row" data-detail="" />
                  </Show>
                )}
              </For>
            </Show>
          </span>
        }
      >
        <span data-slot="sketch-tabs">
          <For each={[0, 1, 2]}>
            {(index) => <span data-slot="sketch-tab" data-active={index === 0 ? "" : undefined} />}
          </For>
        </span>
      </Show>
    </span>
  )
}

export function ModeCheck() {
  return (
    <span data-slot="mode-option-check" aria-hidden="true">
      <Icon name="check" size="small" />
    </span>
  )
}

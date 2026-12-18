import { Icon, type IconProps } from "@opencode/ui/icon"
import { Toast, showToast, type ToastOptions } from "@opencode/ui/toast"
import { makeResizeObserver } from "@solid-primitives/resize-observer"
import { createEffect, type JSX, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { Predicate } from "effect"
import { useLanguage } from "@/runtime/i18n/language"
import { acknowledgeLocalStorageNotice, localStorageNoticePending } from "@/runtime/persistence/storage"

type AppToastOptions = Omit<ToastOptions, "icon"> & {
  icon?: IconProps["name"]
}

// The titlebar already includes the top safe area. Hidden rows occupy no space.
const [header, setHeader] = createStore({ titlebar: 0, tabs: 0 })

export function reserveToastSpace(element: HTMLElement, row: keyof typeof header) {
  const observer = makeResizeObserver(([entry]) => setHeader(row, entry.borderBoxSize[0]?.blockSize ?? 0), {
    box: "border-box",
  })
  observer.observe(element)
  onCleanup(() => setHeader(row, 0))
}

export function ToastRegion() {
  const language = useLanguage()

  // A write can fail before this region mounts, so the notice waits in storage state until shown once.
  createEffect(() => {
    if (!localStorageNoticePending()) return
    acknowledgeLocalStorageNotice()
    showAppToast({
      variant: "error",
      title: language.t("toast.storage.writeFailed.title"),
      description: language.t("toast.storage.writeFailed.description"),
    })
  })

  return (
    <Toast.Region
      style={{
        "--toast-top-inset": `calc(var(--keyboard-top, 0px) + max(env(safe-area-inset-top, 0px), ${header.titlebar}px) + ${header.tabs}px)`,
      }}
    />
  )
}

function showAppToast(options: AppToastOptions | string) {
  if (Predicate.isString(options)) return showToast(options)

  return showToast({
    ...options,
    icon: resolveIcon(options.icon, options.variant),
    actions: options.actions?.map((action) => ({
      ...action,
      variant: action.onClick === "dismiss" ? "secondary" : "primary",
    })),
  })
}

export { showAppToast as showToast }

function resolveIcon(icon: IconProps["name"] | undefined, variant: ToastOptions["variant"]) {
  const name = icon ?? (variant === "success" ? "check" : undefined)

  if (!name) return undefined

  // SAFETY: Solid resolves a function child as a JSX accessor under the toast's render owner, not this imperative
  // call site, so the accessor stands in for the element.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
  return (() => <Icon name={name} />) as unknown as JSX.Element
}

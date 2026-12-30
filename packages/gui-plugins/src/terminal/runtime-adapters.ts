import type { Terminal } from "ghostty-web"

type RecordValue = Record<string, unknown>

const isRecord = (value: unknown): value is RecordValue => {
  return typeof value === "object" && value !== null
}

const isDisposable = (value: unknown): value is { dispose: () => void } => {
  return isRecord(value) && typeof value.dispose === "function"
}

export const disposeIfDisposable = (value: unknown) => {
  if (!isDisposable(value)) return
  value.dispose()
}

const hasSetOption = (value: unknown): value is { setOption: (key: string, next: unknown) => void } => {
  return isRecord(value) && typeof value.setOption === "function"
}

export const setOptionIfSupported = (value: unknown, key: string, next: unknown) => {
  if (!hasSetOption(value)) return
  value.setOption(key, next)
}

export const getHoveredLinkText = (value: unknown) => {
  if (!isRecord(value)) return
  const link = value.currentHoveredLink

  if (!isRecord(link)) return

  if (typeof link.text !== "string") return

  return link.text
}

/**
 * The size that fills the container's content box, or undefined while it is hidden. ghostty-web's FitAddon also leaves
 * 15px for a scrollbar, but the renderer draws the scrollbar over the last columns, so that space would stay empty.
 */
export const terminalFitSize = (container: HTMLElement, term: Terminal) => {
  const cell = term.renderer?.getMetrics()

  if (!cell?.width || !cell.height || !container.clientWidth || !container.clientHeight) return

  const style = getComputedStyle(container)
  const width = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const height = container.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)

  return {
    cols: Math.max(2, Math.floor(width / cell.width)),
    rows: Math.max(1, Math.floor(height / cell.height)),
  }
}

/**
 * Draws every row again in the frame that hides the scrollbar. ghostty-web clears the text under the scrollbar while it
 * shows, and then redraws only rows that change, so the ends of the other rows would stay cut off.
 */
export const redrawUnderScrollbar = (term: Terminal) => {
  const renderer = term.renderer

  if (!renderer) return

  const render = renderer.render.bind(renderer)
  let shown = false

  renderer.render = (buffer, forceAll, viewportY, scrollback, scrollbarOpacity = 1) => {
    const hides = shown && scrollbarOpacity <= 0
    shown = scrollbarOpacity > 0
    render(buffer, forceAll || hides, viewportY, scrollback, scrollbarOpacity)
  }
}

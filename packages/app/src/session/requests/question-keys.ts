type Key = Pick<KeyboardEvent, "key" | "keyCode" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing">

// Shift+Enter picks the highlighted answer or starts a new line in the field.
export function questionEnter(event: Key): "submit" | "select" | undefined {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.altKey) return
  return event.shiftKey && !event.metaKey && !event.ctrlKey ? "select" : "submit"
}

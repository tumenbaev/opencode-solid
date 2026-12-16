---
name: focus-states
description: Use when changing web focus indicators, restoring focus after overlays or item removal, or debugging keyboard focus that pulls a virtualized timeline out of position.
---

# Keyboard focus and restoration

## Which element gets the ring?

`packages/ui/src/styles/base.css` supplies `:focus-visible` with `2px solid var(--v2-border-border-focus)` and `2px` offset. Use `-2px` for full-width rows or clipped edges. Text fields use the caret and focused field styling. Palette options use a background highlight while focus stays in the search input.

## Who restores focus?

- **Overlay:** the dialog context and `Menu` handle this. For raw popovers, wire `createOverlayFocus()` from `packages/ui/src/context/overlay-focus.tsx`: `openChanged` on `onOpenChange`, `restore(event, trigger)` on `onCloseAutoFocus`. Omit the trigger to return to the captured opener.
- **Deleted item:** `data-focus-scope` lets `packages/ui/src/context/focus-rescue.tsx` select the next or previous focus target. Don't mark tab lists as scopes: Kobalte selects tabs on focus.
- **Scrolled-out row:** before unmount, move focus to the viewport with `preventScroll: true` as in `packages/app/src/session/timeline/virtualizer.tsx`. Otherwise rescue can focus another row and scroll it into view.

The **opening** gesture determines the restored ring. Escape after a pointer open should not add a ring; keyboard open followed by Escape should restore it. An outside press that focused another control must keep that focus.

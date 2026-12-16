import { expect, test } from "bun:test"
import {
  _resetIOSDetectionForTests,
  createVirtualizer,
  defaultRangeExtractor,
  observeElementOffset,
  Virtualizer,
} from "@tanstack/solid-virtual"
import { createRoot, createSignal } from "solid-js"
import { filterVirtualIndexes } from "@/session/timeline/virtual-items"

test("end anchoring survives consecutive resizes when the first scroll write is clamped", () => {
  const writes: { offset: number; adjustments?: number }[] = []

  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>({
    count: 5,
    estimateSize: () => 50,
    initialOffset: 50,
    initialRect: { width: 400, height: 200 },
    anchorTo: "end",
    scrollEndThreshold: 1,
    getScrollElement: () => null,
    scrollToFn: (offset, options) => writes.push({ offset, adjustments: options.adjustments }),
    observeElementRect: () => {},
    observeElementOffset: () => {},
  })

  virtualizer.getTotalSize()
  virtualizer.resizeItem(4, 120)
  expect(writes).toEqual([{ offset: 50, adjustments: 70 }])
  writes.length = 0

  virtualizer.resizeItem(4, 200)
  expect(writes).toEqual([{ offset: 120, adjustments: 80 }])
})

test.each([
  { name: "the visible row survives", keys: ["c", "d", "e"] },
  { name: "the leading turn regroups", keys: ["orphan-c", "orphan-d", "e"] },
])("start anchoring preserves the reading position on prepend when $name", ({ keys: previous }) => {
  const root = document.createElement("div")
  const writes: number[] = []

  const options = (keys: string[]) => ({
    count: keys.length,
    estimateSize: () => 50,
    initialOffset: 50,
    initialRect: { width: 400, height: 100 },
    anchorTo: "start" as const,
    getItemKey: (index: number) => keys[index]!,
    getScrollElement: () => root,
    scrollToFn: (offset: number) => writes.push(offset),
    observeElementRect: () => {},
    observeElementOffset: (_element: HTMLDivElement, callback: (offset: number, isScrolling: boolean) => void) => {
      callback(50, false)
    },
  })

  // At offset 50 the second row is the anchor. If it regroups, "e" must stay 50px below the top.
  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>(options(previous))
  virtualizer._willUpdate()
  virtualizer.getVirtualItems()

  virtualizer.setOptions(options(["a", "b", "c", "d", "e"]))
  virtualizer._willUpdate()

  expect(virtualizer.scrollOffset).toBe(150)
  expect(writes.at(-1)).toBe(150)
})

test("losing contact on iOS cancels a jump queued during momentum before the next tap", async () => {
  const root = document.createElement("div")
  Object.defineProperty(root, "scrollHeight", { value: 5000 })
  const writes: number[] = []
  const settled: boolean[] = []
  Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true })
  _resetIOSDetectionForTests()
  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>({
    count: 100,
    estimateSize: () => 50,
    initialRect: { width: 400, height: 300 },
    getScrollElement: () => root,
    observeElementRect: () => {},
    observeElementOffset,
    scrollToFn: (offset) => writes.push(offset),
  })
  const dispose = virtualizer._didMount()
  try {
    virtualizer._willUpdate()
    root.dispatchEvent(new Event("touchstart"))
    root.scrollTop = 400
    root.dispatchEvent(new Event("scroll"))
    root.dispatchEvent(new Event("touchend"))
    virtualizer.scrollToOffset(3000, { onSettled: (reached) => settled.push(reached) })

    // A second finger stops the fling, but the jump still awaits the release.
    root.dispatchEvent(new Event("touchstart"))
    await Promise.resolve()
    expect(settled).toEqual([])
    expect(writes).not.toContain(3000)

    window.dispatchEvent(new Event("blur"))
    root.dispatchEvent(new Event("touchend"))
    await Promise.resolve()
    expect(settled).toEqual([false])
    expect(writes).not.toContain(3000)
  } finally {
    dispose()
    Reflect.deleteProperty(navigator, "userAgent")
    _resetIOSDetectionForTests()
  }
})

test("reactive count updates preserve measured row sizes", () => {
  createRoot((dispose) => {
    const [count, setCount] = createSignal(2)

    const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
      get count() {
        return count()
      },
      getScrollElement: () => null,
      estimateSize: () => 60,
      initialRect: { width: 800, height: 600 },
    })

    expect(virtualizer.getTotalSize()).toBe(120)
    virtualizer.resizeItem(0, 100)
    expect(virtualizer.getTotalSize()).toBe(160)

    setCount(3)

    expect(virtualizer.itemSizeCache.get(0)).toBe(100)
    expect(virtualizer.getTotalSize()).toBe(220)
    dispose()
  })
})

test("explicit measurement refreshes a cached row size with a custom measurer", () => {
  const root = document.createElement("div")
  const element = document.createElement("div")
  element.dataset.index = "0"
  Object.defineProperty(element, "offsetHeight", { value: 120 })

  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>({
    count: 1,
    estimateSize: () => 60,
    initialRect: { width: 400, height: 200 },
    getScrollElement: () => root,
    scrollToFn: () => {},
    observeElementRect: () => {},
    observeElementOffset: () => {},
    measureElement: (node) => node.offsetHeight,
  })

  virtualizer.getTotalSize()
  virtualizer.resizeItem(0, 60)
  virtualizer._willUpdate()
  // Detached rows have no layout and must not replace cached sizes.
  virtualizer.measureElement(element)
  expect(virtualizer.itemSizeCache.get(0)).toBe(60)
  document.body.append(element)
  try {
    virtualizer.measureElement(element)
  } finally {
    element.remove()
  }

  expect(virtualizer.itemSizeCache.get(0)).toBe(120)
  expect(virtualizer.getTotalSize()).toBe(120)
})

test("initial rect projects rows before a scroll element connects", () => {
  createRoot((dispose) => {
    const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
      count: 100,
      getScrollElement: () => null,
      estimateSize: () => 28,
      initialRect: { width: 0, height: 600 },
      overscan: 10,
    })

    expect(virtualizer.getVirtualItems().length).toBeGreaterThan(0)
    dispose()
  })
})

test("clamps oversized offsets with scroll margin and padding changes", () => {
  const options = (paddingEnd: number) => ({
    count: 20,
    estimateSize: () => 60,
    initialOffset: Number.MAX_SAFE_INTEGER,
    initialRect: { width: 800, height: 600 },
    scrollMargin: 64,
    paddingEnd,
    overscan: 1,
    getScrollElement: () => null,
    scrollToFn: () => {},
    observeElementRect: () => {},
    observeElementOffset: () => {},
  })

  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>(options(64))

  expect(virtualizer.getVirtualItems().map((item) => item.index)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19])

  virtualizer.setOptions(options(600))
  expect(virtualizer.getVirtualItems().map((item) => item.index)).toEqual([18, 19])
})

test("stale pinned indexes do not produce missing virtual items after count shrinks", () => {
  createRoot((dispose) => {
    const [count, setCount] = createSignal(2)
    const pinned = [1]

    const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
      get count() {
        return count()
      },
      getScrollElement: () => null,
      estimateSize: () => 60,
      initialRect: { width: 800, height: 600 },
      rangeExtractor: (range) =>
        filterVirtualIndexes([...new Set([...defaultRangeExtractor(range), ...pinned])], range.count),
    })

    expect(virtualizer.getVirtualItems().map((item) => item.index)).toEqual([0, 1])
    setCount(1)
    expect(virtualizer.getVirtualItems().map((item) => item.index)).toEqual([0])
    expect(() => new Map(virtualizer.getVirtualItems().map((item) => [item.key, item]))).not.toThrow()
    dispose()
  })
})

test("snapshots materialize only measured rows and restore their current geometry", () => {
  const options = {
    count: 100,
    getItemKey: (index: number) => `row-${index}`,
    estimateSize: () => 60,
    getScrollElement: () => null,
    scrollToFn: () => {},
    observeElementRect: () => {},
    observeElementOffset: () => {},
  }

  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>(options)
  expect(virtualizer.getTotalSize()).toBe(6000)
  virtualizer.resizeItem(4, 100)
  virtualizer.resizeItem(99, 140)
  const measurements = virtualizer.getMeasurements()
  const reads: number[] = []
  virtualizer.getMeasurements = () =>
    new Proxy(measurements, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads.push(Number(key))

        // oxlint-disable-next-line no-restricted-globals -- Proxy forwarding requires receiver-aware property access.
        return Reflect.get(target, key, receiver)
      },
    })

  const snapshot = virtualizer.takeSnapshot()
  expect(reads).toEqual([4, 99])
  expect(snapshot).toEqual([
    { index: 4, key: "row-4", start: 240, size: 100, end: 340, lane: 0 },
    { index: 99, key: "row-99", start: 5980, size: 140, end: 6120, lane: 0 },
  ])
  const restored = new Virtualizer<HTMLDivElement, HTMLDivElement>({ ...options, initialMeasurementsCache: snapshot })
  expect(restored.getTotalSize()).toBe(6120)
  expect(restored.takeSnapshot()).toEqual(snapshot)
  restored.setOptions({ ...options, count: 10 })
  restored.resizeItem(4, 80)
  expect(restored.takeSnapshot()).toEqual([{ index: 4, key: "row-4", start: 240, size: 80, end: 320, lane: 0 }])
})

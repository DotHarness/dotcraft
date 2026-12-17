import type { TurnVirtualLayout, TurnVirtualWindowState } from './turnVirtualLayout'

export interface ReadingAnchor {
  key: string
  offset: number
  scrollTop: number
}

export interface TurnWindowCache {
  width: number
  gap: number
  heights: Record<string, number>
  window: TurnVirtualWindowState
}

const windows = new Map<string, TurnWindowCache>()

export function clearTurnWindows(): void {
  windows.clear()
}

export function savedTurnWindow(identity?: string): TurnWindowCache | undefined {
  return identity ? windows.get(identity) : undefined
}

export function saveTurnWindow(identity: string, snapshot: TurnWindowCache): void {
  windows.delete(identity)
  windows.set(identity, snapshot)
  if (windows.size > 30) windows.delete(windows.keys().next().value!)
}

export function zoomOf(el: HTMLElement): number {
  return (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1
}

export function rowRect(node: HTMLElement): DOMRect {
  const rect = node.getBoundingClientRect()
  return rect.height ? rect : node.firstElementChild?.getBoundingClientRect() ?? rect
}

export function readAnchor(scroll: HTMLElement): ReadingAnchor | undefined {
  const view = scroll.getBoundingClientRect()
  for (const row of scroll.querySelectorAll<HTMLElement>('[data-reading-key]')) {
    const box = rowRect(row)
    if (box.height && box.bottom > view.top && box.top < view.bottom) {
      return { key: row.dataset.readingKey!, offset: (box.top - view.top) / zoomOf(scroll), scrollTop: scroll.scrollTop }
    }
  }
  return undefined
}

export function restoreAnchorTop(scroll: HTMLElement, anchor: ReadingAnchor): number {
  const row = Array.from(scroll.querySelectorAll<HTMLElement>('[data-reading-key]'))
    .find(node => node.dataset.readingKey === anchor.key)
  if (!row) return anchor.scrollTop
  return scroll.scrollTop + (rowRect(row).top - scroll.getBoundingClientRect().top) / zoomOf(scroll) - anchor.offset
}

export function initialWindowRange(cache: TurnWindowCache | undefined, layout: TurnVirtualLayout) {
  if (!cache) return null
  const { renderedRange, turnKeys } = cache.window
  const index = layout.turnIndexByKey.get(turnKeys[renderedRange.startIndex])
  if (index === undefined) return null
  return { startIndex: index, endIndex: Math.min(layout.turnKeys.length, index + renderedRange.endIndex - renderedRange.startIndex) }
}

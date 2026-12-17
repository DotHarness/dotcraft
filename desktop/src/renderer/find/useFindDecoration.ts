import { useEffect } from 'react'
import { activeFindMatch, useFindStore } from '../stores/findStore'
import { applyHighlights, canDecorate, clearHighlights, rangesIn, revealRange } from './decorate'
import { getFindSurface, listFindSurfaces } from './registry'
import type { FindMatch } from './types'
import { conversationBlocks, messageRanges } from './conversationBlocks'

function rowElement(match: FindMatch): HTMLElement | null {
  const surface = getFindSurface(match.surfaceId)
  const container = surface?.getContainer() ?? null
  if (container === null || match.lineId === undefined) return null
  const line = `[data-line="${CSS.escape(match.lineId)}"]`
  const selector = match.scopeSelector === undefined ? line : `${match.scopeSelector} ${line}`
  return container.querySelector<HTMLElement>(selector)
}

function repaint(query: string, active: FindMatch | undefined): Range | undefined {
  const trimmed = query.trim()
  if (trimmed.length === 0) {
    clearHighlights()
    return undefined
  }

  const all: Range[] = []
  let activeRange: Range | undefined

  for (const surface of listFindSurfaces()) {
    const container = surface.getContainer()
    if (container === null) continue
    if (surface.domain === 'conversation') {
      for (const [key, parts] of conversationBlocks(container)) {
        const ranges = messageRanges(parts, trimmed)
        if (active?.surfaceId === surface.id && active.segmentKey === key) activeRange = ranges[active.occurrence]
        all.push(...ranges)
      }
      continue
    }
    const ranges = rangesIn(container, trimmed)
    if (active !== undefined && active.surfaceId === surface.id && activeRange === undefined) {
      const row = rowElement(active)
      if (row !== null) {
        // Several matches can share a row, so the occurrence index is what
        // distinguishes them once the model offsets are gone.
        const inRow = ranges.filter((range) => row.contains(range.startContainer))
        activeRange = inRow[active.occurrence]
      }
    }
    all.push(...ranges)
  }

  applyHighlights(all, activeRange)
  return activeRange
}

export function useFindDecoration(): void {
  const open = useFindStore((state) => state.open)
  const query = useFindStore((state) => state.searchedQuery)
  const revision = useFindStore((state) => state.revision)
  const active = useFindStore(activeFindMatch)
  const activeId = active?.id
  const navigation = useFindStore(state => state.navigation)

  useEffect(() => {
    const match = activeFindMatch(useFindStore.getState())
    if (open && match && match.id === activeId) return getFindSurface(match.surfaceId)?.reveal?.(match)
  }, [open, query, activeId, navigation])

  useEffect(() => {
    if (!open || !canDecorate()) {
      clearHighlights()
      return
    }
    const revealedBySurface = active && getFindSurface(active.surfaceId)?.reveal

    let frame = 0
    const schedule = (): void => {
      cancelAnimationFrame(frame)
      // At most one repaint per frame: a virtualized list mutates continuously while
      // scrolling, and re-walking its text on each mutation costs more than the scroll.
      frame = requestAnimationFrame(() => { repaint(query, active) })
    }

    // Immediate: only mutation-driven repaints are coalesced, and an occluded window
    // runs no animation frames at all.
    const activeRange = repaint(query, active)
    if (!revealedBySurface && activeRange !== undefined) revealRange(activeRange)

    const observers = listFindSurfaces()
      .map((surface) => {
        const container = surface.getContainer()
        if (container === null) return undefined
        const observer = new MutationObserver(schedule)
        observer.observe(container, {
          childList: true, subtree: true, characterData: true,
          ...(surface.domain === 'conversation' ? { attributeFilter: ['inert', 'hidden', 'aria-hidden', 'data-find-segment'] } : {})
        })
        return observer
      })
      .filter((observer): observer is MutationObserver => observer !== undefined)

    return () => {
      cancelAnimationFrame(frame)
      for (const observer of observers) observer.disconnect()
      clearHighlights()
    }
  }, [open, query, revision, active])
}

import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { computeTurnVirtualLayout, type TurnVirtualEntry, type TurnVirtualLayout } from './turnVirtualLayout'
import { rowRect, zoomOf, type TurnWindowCache } from './turnViewport'

export function useTurnMeasurements(
  container: RefObject<HTMLElement | null>,
  entries: readonly TurnVirtualEntry[],
  saved: TurnWindowCache | undefined,
  onLatestResize: (layout: TurnVirtualLayout) => void
) {
  const [metrics] = useState(() => ({
    width: saved?.width ?? 0,
    gap: saved?.gap ?? 0,
    heights: { ...saved?.heights } as Record<string, number>
  }))
  const [revision, setRevision] = useState(0)
  const layout = useMemo(() => computeTurnVirtualLayout({
    entries, gapPx: metrics.gap, measuredHeightsByKey: metrics.heights
  }), [entries, metrics, revision])

  const [rows] = useState(() => new Map<string, HTMLElement>())
  const [pending] = useState(() => new Set<HTMLElement>())
  const observer = useRef<ResizeObserver | null>(null)
  const passes = useRef(0)
  const nextFrame = useRef<number | null>(null)
  const bind = useCallback((key: string, node: HTMLElement | null) => {
    const old = rows.get(key)
    if (old) {
      observer.current?.unobserve(old)
      pending.delete(old)
      rows.delete(key)
    }
    if (node) {
      rows.set(key, node)
      pending.add(node)
      observer.current?.observe(node)
    }
  }, [pending, rows])

  const measure = useEffectEvent((nodes: Iterable<HTMLElement>, resize: boolean) => {
    const list = container.current!
    const parent = list.parentElement!
    const width = list.clientWidth
    const zoom = zoomOf(list)
    const scale = zoom * (window.devicePixelRatio || 1)
    const round = (px: number): number => Math.round(px * scale) / scale
    let rebuild = false
    if (width !== metrics.width || !metrics.gap) {
      const gap = Number.parseFloat(getComputedStyle(parent).rowGap)
      if (Number.isFinite(gap) && metrics.gap !== round(gap)) {
        metrics.gap = round(gap)
        rebuild = true
      }
      if (width > 0 && metrics.width !== width) {
        if (metrics.width) {
          metrics.heights = {}
          nodes = rows.values()
          rebuild = true
        }
        metrics.width = width
      }
    }

    const tail = layout.turnKeys.length - 1
    let tailSlot: HTMLElement | undefined
    for (const node of nodes) {
      const slot = node.parentElement
      const key = slot?.dataset.rowKey
      if (!slot || !key || rows.get(key) !== node) continue
      const height = round(rowRect(node).height / zoom)
      if (height <= 0 || metrics.heights[key] === height) continue
      metrics.heights[key] = height
      if (key === layout.turnKeys[tail] && !slot.hasAttribute('data-retained')) tailSlot = slot
      else rebuild = true
    }

    if (rebuild) {
      const commit = (): void => setRevision(value => value + 1)
      if (resize) flushSync(commit)
      else commit()
    } else if (tailSlot) {
      const tailHeight = metrics.heights[layout.turnKeys[tail]]
      layout.totalHeightPx += tailHeight - layout.heightsPx[tail]
      layout.heightsPx[tail] = tailHeight
      tailSlot.style.height = `${tailHeight}px`
      list.style.height = `${layout.totalHeightPx}px`
      onLatestResize(layout)
    }
  })

  useLayoutEffect(() => {
    const ro = new ResizeObserver(records => {
      measure(records.map(record => record.target as HTMLElement), true)
    })
    observer.current = ro
    ro.observe(container.current!)
    for (const node of rows.values()) ro.observe(node)
    return () => {
      ro.disconnect()
      observer.current = null
      if (nextFrame.current !== null) cancelAnimationFrame(nextFrame.current)
      nextFrame.current = null
    }
  }, [container, rows])

  useLayoutEffect(() => {
    if (!pending.size) {
      passes.current = 0
      return
    }
    if (nextFrame.current !== null) return
    if (++passes.current > 8) {
      nextFrame.current = requestAnimationFrame(() => {
        nextFrame.current = null
        passes.current = 0
        const batch = [...pending]
        pending.clear()
        measure(batch, true)
      })
      return
    }
    const batch = [...pending]
    pending.clear()
    measure(batch, false)
  })

  return { layout, metrics, rows, bind }
}

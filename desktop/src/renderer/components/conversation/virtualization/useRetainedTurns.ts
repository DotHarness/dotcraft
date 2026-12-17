import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { TurnVirtualLayout, TurnVirtualRange } from './turnVirtualLayout'

function keyAt(root: HTMLElement, node: Node | null): string | undefined {
  const element = node instanceof Element ? node : node?.parentElement
  const row = element?.closest<HTMLElement>('[data-reading-key]')
  return row && root.contains(row) ? row.dataset.readingKey : undefined
}

export function useRetainedTurns(
  root: RefObject<HTMLElement | null>,
  layout: TurnVirtualLayout,
  range: TurnVirtualRange,
  editingKey?: string
): number[] {
  const [active, setActive] = useState<string[]>([])
  const recent = useRef<string[]>([])
  const { turnKeys, turnIndexByKey } = layout
  const { startIndex, endIndex } = range

  useLayoutEffect(() => {
    const list = root.current!
    const doc = list.ownerDocument
    const refresh = (): void => {
      const retained = new Set<string>()
      const focus = keyAt(list, doc.activeElement)
      if (focus) retained.add(focus)
      const selection = doc.getSelection()
      if (selection && !selection.isCollapsed && selection.rangeCount) {
        const span = selection.getRangeAt(0)
        const first = turnIndexByKey.get(keyAt(list, span.startContainer) ?? '')
        const last = turnIndexByKey.get(keyAt(list, span.endContainer) ?? '')
        if (first !== undefined || last !== undefined) {
          for (let i = first ?? 0; i <= (last ?? turnKeys.length - 1); i++) retained.add(turnKeys[i])
        }
      }
      for (const media of list.querySelectorAll<HTMLMediaElement>('video, audio')) {
        if (media.paused || media.ended) continue
        const key = keyAt(list, media)
        if (key) retained.add(key)
      }
      setActive(previous => previous.length === retained.size && previous.every(key => retained.has(key))
        ? previous : [...retained])
    }
    const events = ['focusin', 'focusout', 'play', 'pause', 'ended', 'emptied']
    for (const event of events) list.addEventListener(event, refresh, true)
    doc.addEventListener('selectionchange', refresh)
    refresh()
    return () => {
      for (const event of events) list.removeEventListener(event, refresh, true)
      doc.removeEventListener('selectionchange', refresh)
    }
  }, [root, turnIndexByKey, turnKeys])

  const rows: number[] = []
  for (let i = startIndex; i < endIndex; i++) rows.push(i)
  const warm = recent.current.filter(key => {
    const i = turnIndexByKey.get(key)
    return i !== undefined && (i < startIndex || i >= endIndex) && i >= startIndex - 4 && i < endIndex + 4
  }).slice(0, 4)
  useLayoutEffect(() => {
    recent.current = [...turnKeys.slice(startIndex, endIndex), ...warm]
  }, [turnKeys, startIndex, endIndex, warm])

  for (const key of new Set([...warm, ...active, editingKey])) {
    const index = key && turnIndexByKey.get(key)
    if (typeof index === 'number' && (index < startIndex || index >= endIndex)) rows.push(index)
  }
  return rows.sort((a, b) => a - b)
}

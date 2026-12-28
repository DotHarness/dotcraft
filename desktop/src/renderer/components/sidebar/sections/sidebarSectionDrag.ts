import type { DragEvent, HTMLAttributes } from 'react'
import { create } from 'zustand'
import { THREAD_DRAG_MIME } from '../../../utils/threadReferences'
import { sidebarSectionItemKey, type SidebarSectionItem } from '../../../../shared/sidebarSections'

const SECTION_ITEM_MIME = 'application/x-dotcraft-sidebar-section-item'

interface SectionDrag {
  item: SidebarSectionItem
  beforeMove?: () => Promise<void> | void
}

export const useSidebarSectionDragStore = create<{
  source: SectionDrag | null
  target: string | null
}>(() => ({ source: null, target: null }))

export function clearSidebarSectionDrag(): void {
  useSidebarSectionDragStore.setState({ source: null, target: null })
}

export function useSidebarSectionDrag(
  item: SidebarSectionItem | null,
  beforeMove?: () => Promise<void> | void
): {
  dragging: boolean
  sourceProps: Pick<HTMLAttributes<HTMLElement>, 'draggable' | 'onDragStart' | 'onDragEnd'>
} {
  const key = item ? sidebarSectionItemKey(item) : null
  const dragging = useSidebarSectionDragStore((state) =>
    key != null && state.source != null && sidebarSectionItemKey(state.source.item) === key
  )
  return {
    dragging,
    sourceProps: {
      draggable: item != null || undefined,
      onDragStart(event: DragEvent<HTMLElement>) {
        if (!item) return
        const key = sidebarSectionItemKey(item)
        event.dataTransfer.setData(SECTION_ITEM_MIME, key)
        if (item.kind === 'thread') event.dataTransfer.setData(THREAD_DRAG_MIME, key)
        event.dataTransfer.effectAllowed = item.kind === 'thread' ? 'linkMove' : 'move'
        useSidebarSectionDragStore.setState({ source: { item, beforeMove }, target: null })
      },
      onDragEnd: clearSidebarSectionDrag
    }
  }
}

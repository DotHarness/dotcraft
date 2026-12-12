import type { ConversationTurn } from '../../types/conversation'
import type { FloatingChatSize, FloatingDockPosition } from '../../stores/floatingChatStore'

export type FloatingDropTarget =
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'top-left'
  | 'top-right'
  | 'bubble-bottom-left'
  | 'bubble-bottom-right'
  | 'right-pane'

export interface FloatingPoint {
  x: number
  y: number
}

export const FLOATING_EDGE_INSET = 16
export const FLOATING_BUBBLE_SIZE = 36
export const FLOATING_DEFAULT_EXPANDED_SIZE: FloatingChatSize = { width: 480, height: 540 }
export const FLOATING_DEFAULT_COMPACT_WIDTH = 440
export const FLOATING_DETAIL_HEADER_SAFE_TOP = 44

const FLOATING_MIN_SIZE: FloatingChatSize = { width: 340, height: 340 }
const FLOATING_MAX_WIDTH = 768

export function coerceMinimizedCorner(
  dock: FloatingDockPosition
): Exclude<FloatingDockPosition, 'bottom-center'> {
  return dock === 'bottom-center' ? 'bottom-right' : dock
}

export function isTopDock(dock: FloatingDockPosition): boolean {
  return dock.startsWith('top-')
}

export function isLeftDock(dock: FloatingDockPosition): boolean {
  return dock.endsWith('-left')
}

export function clampFloatingSize(
  requested: FloatingChatSize,
  viewport: FloatingChatSize,
  dock: FloatingDockPosition,
  isCompact: boolean,
  compactHeight: number,
  topOffset = FLOATING_DETAIL_HEADER_SAFE_TOP
): FloatingChatSize {
  const usableHeight = Math.max(240, viewport.height - topOffset - FLOATING_EDGE_INSET * 2)
  const maxWidth = dock === 'bottom-center'
    ? Math.max(FLOATING_MIN_SIZE.width, Math.min(FLOATING_MAX_WIDTH, viewport.width - FLOATING_EDGE_INSET * 2))
    : Math.max(FLOATING_MIN_SIZE.width, Math.min(FLOATING_MAX_WIDTH, Math.floor(viewport.width * 0.62)))
  const width = Math.min(maxWidth, Math.max(FLOATING_MIN_SIZE.width, requested.width))
  const height = isCompact
    ? Math.min(usableHeight, Math.max(96, compactHeight))
    : Math.min(usableHeight, Math.max(Math.min(FLOATING_MIN_SIZE.height, usableHeight), requested.height))
  return { width: Math.round(width), height: Math.round(height) }
}

export function resolveFloatingDropTarget(
  pointer: FloatingPoint,
  viewport: FloatingChatSize,
  isMinimized: boolean,
  topOffset = FLOATING_DETAIL_HEADER_SAFE_TOP
): {
  target: FloatingDropTarget
  dock: FloatingDockPosition
  shouldMinimize: boolean
  isRightPane: boolean
} {
  const usableTop = topOffset + 48
  const rightPaneThreshold = viewport.width - 56
  if (pointer.x >= rightPaneThreshold && pointer.y > usableTop && pointer.y < viewport.height - 72) {
    return { target: 'right-pane', dock: 'bottom-right', shouldMinimize: false, isRightPane: true }
  }

  const nearBottom = pointer.y >= viewport.height - 64
  if (!isMinimized && nearBottom && pointer.x <= 68) {
    return { target: 'bubble-bottom-left', dock: 'bottom-left', shouldMinimize: true, isRightPane: false }
  }
  if (!isMinimized && nearBottom && pointer.x >= viewport.width - 68) {
    return { target: 'bubble-bottom-right', dock: 'bottom-right', shouldMinimize: true, isRightPane: false }
  }

  const topThreshold = topOffset + (viewport.height - topOffset) * 0.36
  if (pointer.y < topThreshold) {
    const dock: FloatingDockPosition = pointer.x < viewport.width / 2 ? 'top-left' : 'top-right'
    return { target: dock, dock, shouldMinimize: false, isRightPane: false }
  }

  if (!isMinimized && pointer.x >= viewport.width * 0.3 && pointer.x <= viewport.width * 0.7) {
    return { target: 'bottom-center', dock: 'bottom-center', shouldMinimize: false, isRightPane: false }
  }

  const dock: FloatingDockPosition = pointer.x < viewport.width / 2 ? 'bottom-left' : 'bottom-right'
  return { target: dock, dock, shouldMinimize: false, isRightPane: false }
}

export function extractLatestAssistantPreview(
  turns: readonly ConversationTurn[]
): { turnId: string; text: string } | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]
    if (!turn) continue
    for (let j = turn.items.length - 1; j >= 0; j -= 1) {
      const item = turn.items[j]
      if (item?.type !== 'agentMessage' || !item.text) continue
      const normalized = item.text
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/[#>*_`\[\]()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (normalized) {
        return { turnId: turn.id, text: normalized }
      }
    }
  }
  return null
}

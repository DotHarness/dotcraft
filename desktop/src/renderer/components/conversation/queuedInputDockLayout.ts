const SCROLL_BUTTON_BASE_BOTTOM_PX = 10
const SCROLL_BUTTON_DOCK_GAP_PX = 10
const CHANGES_PILL_CELL_PX = 32
const CHANGES_PILL_BOTTOM_GAP_PX = 4
export const MESSAGE_STREAM_BOTTOM_BASE_PX = 40

export function estimateQueuedInputDockHeightPx(queuedInputCount: number): number {
  if (queuedInputCount === 0) return 0
  const rowsHeight = queuedInputCount * 30 + (queuedInputCount - 1) * 2
  const verticalPadding = 12
  return rowsHeight + verticalPadding
}

export function transcriptDockLayout(queuedInputCount: number, floatingPillVisible = false) {
  const dockHeightPx = estimateQueuedInputDockHeightPx(queuedInputCount)
  const dockOffsetPx = dockHeightPx > 0 ? dockHeightPx + SCROLL_BUTTON_DOCK_GAP_PX : 0
  const floatingPillBottomPx = dockOffsetPx || CHANGES_PILL_BOTTOM_GAP_PX
  const scrollButtonBottomOffsetPx = SCROLL_BUTTON_BASE_BOTTOM_PX + dockOffsetPx
    + (floatingPillVisible ? CHANGES_PILL_CELL_PX : 0)
  const bottomClearancePx = MESSAGE_STREAM_BOTTOM_BASE_PX + dockHeightPx
  return { bottomClearancePx, scrollButtonBottomOffsetPx, floatingPillBottomPx }
}

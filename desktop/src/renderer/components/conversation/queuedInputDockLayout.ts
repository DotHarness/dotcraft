export function estimateQueuedInputDockHeightPx(queuedInputCount: number): number {
  if (queuedInputCount === 0) return 0
  const rowsHeight = queuedInputCount * 30 + (queuedInputCount - 1) * 2
  const verticalPadding = 12
  return rowsHeight + verticalPadding
}

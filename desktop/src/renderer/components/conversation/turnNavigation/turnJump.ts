import { openThreadHistoryAround } from '../../../stores/threadHistoryStore'
import { prefersReducedMotion } from '../../../utils/appearance'
import type { TurnNavigationEntry } from './navigationIndex'
import { zoomOf } from '../virtualization/turnViewport'
import { beginTurnReveal, waitForRevealTarget, type ScrollToLoadedTurn } from './turnReveal'

const POSITION_TOLERANCE_PX = 24
const DRIFT_RECHECK_MS = 350
const FLASH_FILL = 'color-mix(in srgb, var(--text-primary) 14%, var(--user-message-bg))'
const FLASH_KEYFRAMES: Keyframe[] = [
  { backgroundColor: FLASH_FILL },
  { backgroundColor: FLASH_FILL, offset: 0.35 },
  { backgroundColor: 'var(--user-message-bg)' }
]
const FLASH_TIMING: KeyframeAnimationOptions = { duration: 1400, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }

export type JumpMode = 'jump' | 'scrub'
type AdjacentDirection = 'previous' | 'next'

export function viewportStart(scrollEl: HTMLElement): { top: number; zoom: number } {
  const zoom = zoomOf(scrollEl)
  const padding = Number.parseFloat(getComputedStyle(scrollEl).scrollPaddingTop) || 0
  return { top: scrollEl.getBoundingClientRect().top + padding * zoom, zoom }
}

export function userMessageElements(scrollEl: HTMLElement): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>()
  for (const message of scrollEl.querySelectorAll<HTMLElement>('[data-user-message-id]')) {
    const turnId = message.closest<HTMLElement>('[data-turn-id]')?.dataset.turnId
    if (turnId) elements.set(`${turnId}:${message.dataset.userMessageId}`, message)
  }
  return elements
}

function findEntryTarget(scrollEl: HTMLElement, entry: TurnNavigationEntry): HTMLElement | undefined {
  for (const node of scrollEl.querySelectorAll<HTMLElement>('[data-user-message-id]')) {
    if (entry.content && node.dataset.userMessageId !== entry.content.userItemId) continue
    if (node.closest<HTMLElement>('[data-turn-id]')?.dataset.turnId === entry.turnId) return node
  }
}

function scrollToTarget(scrollEl: HTMLElement, message: HTMLElement, smooth: boolean, signal: AbortSignal): void {
  const reduced = prefersReducedMotion()
  const align = (): void => {
    const viewport = scrollEl.getBoundingClientRect()
    const distant = viewport.height > 0 && Math.abs(message.getBoundingClientRect().top - viewport.top) > viewport.height
    message.scrollIntoView({ behavior: smooth && !reduced && !distant ? 'smooth' : 'instant', block: 'start' })
  }
  align()
  if (!reduced) message.querySelector<HTMLElement>('[data-user-message-bubble]')?.animate?.(FLASH_KEYFRAMES, FLASH_TIMING)
  if (!smooth) return
  window.setTimeout(() => {
    if (signal.aborted || !scrollEl.isConnected || !scrollEl.contains(message)) return
    const { top, zoom } = viewportStart(scrollEl)
    if (Math.abs(message.getBoundingClientRect().top - top) > POSITION_TOLERANCE_PX * zoom) align()
  }, DRIFT_RECHECK_MS)
}

export function isReachable(
  scrollEl: HTMLElement,
  entry: TurnNavigationEntry,
  hasLoadedTurn?: (turnId: string) => boolean
): boolean {
  return entry.position !== null || hasLoadedTurn?.(entry.turnId) || !!findEntryTarget(scrollEl, entry)
}

export async function jumpToEntry(
  scrollEl: HTMLElement,
  threadId: string,
  entry: TurnNavigationEntry,
  mode: JumpMode,
  scrollToTurn?: ScrollToLoadedTurn,
  hasLoadedTurn?: (turnId: string) => boolean
): Promise<void> {
  const { signal } = beginTurnReveal(scrollEl)
  const find = () => findEntryTarget(scrollEl, entry)
  const target = find()
  if (target) {
    scrollToTarget(scrollEl, target, mode === 'jump', signal)
    return
  }
  try {
    if (entry.position && !hasLoadedTurn?.(entry.turnId)) {
      if (mode === 'scrub') return
      const loaded = await openThreadHistoryAround(threadId, entry.position, signal)
      if (signal.aborted || loaded !== entry.turnId) return
      // Allow the history commit to reach the virtual list before requesting its row.
      await new Promise<number>(requestAnimationFrame)
    }
    if (signal.aborted || !scrollEl.isConnected) return
    if (!find() && scrollToTurn) {
      const row = await scrollToTurn(entry.turnId, { signal })
      if (signal.aborted || !row) return
    }
    const revealed = await waitForRevealTarget(scrollEl, signal, find)
    if (revealed && !signal.aborted) scrollToTarget(scrollEl, revealed, false, signal)
  } catch (error) {
    if (!signal.aborted) console.error('turn navigation reveal failed:', error)
  }
}

export function pickAdjacentEntry(
  entries: readonly TurnNavigationEntry[],
  rendered: ReadonlyArray<{ index: number; top: number }>,
  viewportTop: number,
  direction: AdjacentDirection,
  zoom = 1
): TurnNavigationEntry | null {
  if (rendered.length === 0) return (direction === 'next' ? entries[0] : entries[entries.length - 1]) ?? null
  const tolerance = POSITION_TOLERANCE_PX * zoom
  for (let position = rendered.length - 1; position >= 0; position--) {
    const { index, top } = rendered[position]
    if (top > viewportTop + tolerance) continue
    if (direction === 'next') return entries[index + 1] ?? null
    return top < viewportTop - tolerance ? entries[index] : entries[index - 1] ?? null
  }
  return entries[rendered[0].index] ?? null
}

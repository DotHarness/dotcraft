import type { VirtualizedTurnListHandle } from '../virtualization/VirtualizedTurnList'

export type ScrollToLoadedTurn = VirtualizedTurnListHandle['scrollToTurn']

const pending = new WeakMap<HTMLElement, AbortController>()
const RENDER_TIMEOUT_MS = 1500

export function cancelTurnReveal(scrollEl: HTMLElement): void {
  pending.get(scrollEl)?.abort()
  pending.delete(scrollEl)
}

export function beginTurnReveal(scrollEl: HTMLElement): AbortController {
  cancelTurnReveal(scrollEl)
  const controller = new AbortController()
  pending.set(scrollEl, controller)
  scrollEl.dispatchEvent(new Event('dc-turn-reveal'))
  return controller
}

export function waitForRevealTarget(
  scrollEl: HTMLElement,
  signal: AbortSignal,
  find: () => HTMLElement | undefined
): Promise<HTMLElement | null> {
  const deadline = performance.now() + RENDER_TIMEOUT_MS
  return new Promise((resolve) => {
    const check = (): void => {
      if (signal.aborted || !scrollEl.isConnected || performance.now() > deadline) {
        resolve(null)
        return
      }
      const target = find()
      if (target) resolve(target)
      else requestAnimationFrame(check)
    }
    check()
  })
}

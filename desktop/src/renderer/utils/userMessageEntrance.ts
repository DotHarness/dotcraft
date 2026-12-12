import { useLayoutEffect, type RefObject } from 'react'

export type UserMessageEntranceMode = 'rise' | 'fade'

export const USER_MESSAGE_ENTRANCE_DURATION_MS = 150
export const USER_MESSAGE_ENTRANCE_MAX_OFFSET_PX = 16
const COMPOSER_CLEARANCE_PX = 8
const MAX_PENDING_ENTRIES = 32
const PENDING_TTL_MS = 10_000

interface EntranceRecord {
  expiresAt: number
  state: 'pending' | Animation
}

const pendingEntrances = new Map<string, EntranceRecord>()

function pruneExpired(now: number): void {
  for (const [key, entry] of pendingEntrances) {
    if (entry.expiresAt <= now) pendingEntrances.delete(key)
  }
}

export function markUserMessageSent(messageId: string | undefined): void {
  if (!messageId) return
  const now = Date.now()
  pruneExpired(now)
  pendingEntrances.delete(messageId)
  pendingEntrances.set(messageId, { expiresAt: now + PENDING_TTL_MS, state: 'pending' })
  while (pendingEntrances.size > MAX_PENDING_ENTRIES) {
    const oldest = pendingEntrances.keys().next().value
    if (oldest === undefined) break
    pendingEntrances.delete(oldest)
  }
}

export function resetUserMessageEntranceState(): void {
  pendingEntrances.clear()
}

function prefersReducedMotion(doc: Document): boolean {
  return doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function isElementVisible(el: HTMLElement): boolean {
  const withCheck = el as HTMLElement & {
    checkVisibility?: (options?: { visibilityProperty?: boolean }) => boolean
  }
  return withCheck.checkVisibility?.({ visibilityProperty: true }) !== false
}

function computeRiseOffsetPx(el: HTMLElement): number {
  const composer = el
    .closest('[data-conversation-surface]')
    ?.querySelector<HTMLElement>('[data-composer-card]')
  if (!composer) return USER_MESSAGE_ENTRANCE_MAX_OFFSET_PX
  const zoom = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1
  const gap = (composer.getBoundingClientRect().top - el.getBoundingClientRect().bottom) / zoom - COMPOSER_CLEARANCE_PX
  return Math.min(USER_MESSAGE_ENTRANCE_MAX_OFFSET_PX, Math.max(0, gap))
}

function buildRiseKeyframes(offsetPx: number): Keyframe[] {
  return [
    { opacity: 0, transform: `translateY(${offsetPx}px)` },
    { opacity: 1, transform: 'translateY(0)' }
  ]
}

function startEntranceAnimation(el: HTMLElement, mode: UserMessageEntranceMode): Animation | null {
  const doc = el.ownerDocument
  if (doc.hidden || prefersReducedMotion(doc) || typeof el.animate !== 'function') return null

  const initialOffsetPx = mode === 'rise' ? computeRiseOffsetPx(el) : 0
  const keyframes: Keyframe[] = mode === 'fade'
    ? [{ opacity: 0 }, { opacity: 1 }]
    : buildRiseKeyframes(initialOffsetPx)

  const anim = el.animate(keyframes, {
    duration: USER_MESSAGE_ENTRANCE_DURATION_MS,
    easing: 'ease-out'
  })

  if (mode === 'rise') {
    // Parent send-scroll runs in a later useLayoutEffect, so re-measure before the first paint.
    queueMicrotask(() => {
      const effect = anim.effect
      if (
        anim.playState === 'finished' ||
        anim.playState === 'idle' ||
        !(effect instanceof KeyframeEffect) ||
        effect.target !== el
      ) {
        return
      }
      const nextOffsetPx = computeRiseOffsetPx(el)
      if (nextOffsetPx !== initialOffsetPx) {
        effect.setKeyframes(buildRiseKeyframes(nextOffsetPx))
      }
    })
  }

  const onVisibilityChange = (): void => {
    if (doc.hidden) anim.cancel()
  }
  doc.addEventListener('visibilitychange', onVisibilityChange)
  const detach = (): void => {
    doc.removeEventListener('visibilitychange', onVisibilityChange)
  }
  void anim.finished.then(detach, detach)
  return anim
}

export function useUserMessageEntrance(
  ref: RefObject<HTMLElement | null>,
  messageId: string | undefined,
  mode: UserMessageEntranceMode = 'rise'
): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!messageId || !el || !isElementVisible(el)) return

    const now = Date.now()
    const record = pendingEntrances.get(messageId)
    if (!record) return
    if (record.expiresAt <= now) {
      pendingEntrances.delete(messageId)
      return
    }

    const anim = record.state === 'pending'
      ? startEntranceAnimation(el, mode)
      : record.state
    const effect = anim?.effect

    if (!anim || typeof KeyframeEffect === 'undefined' || !(effect instanceof KeyframeEffect)) {
      pendingEntrances.delete(messageId)
      return
    }

    effect.target = el
    if (record.state === 'pending') {
      pendingEntrances.set(messageId, { expiresAt: record.expiresAt, state: anim })
      const cleanup = (): void => {
        if (pendingEntrances.get(messageId)?.state === anim) pendingEntrances.delete(messageId)
      }
      void anim.finished.then(cleanup, cleanup)
    }

    return () => {
      if (effect.target === el) {
        effect.target = null
        queueMicrotask(() => {
          if (effect.target == null) anim.cancel()
        })
      }
    }
  }, [messageId, mode, ref])
}

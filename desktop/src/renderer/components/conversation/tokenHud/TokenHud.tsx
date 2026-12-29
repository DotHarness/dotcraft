import type { DesktopPluginComposerSurfaceContext } from '@dotcraft/plugin'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react'
import { createPortal } from 'react-dom'
import type { LinkedChatSummary } from '../../../../shared/linkedChats'
import { useT } from '../../../contexts/LocaleContext'
import { useConnectionStore } from '../../../stores/connectionStore'
import { useLinkedChats } from '../../../stores/linkedChatsStore'
import { useUIStore } from '../../../stores/uiStore'
import { openLinkedChat } from '../../conductor/followedChats'
import { useFollowedUsage } from './followedUsage'
import { useCountedValue, useSpeedTrend, type SpeedTrend } from './speedTrend'
import { ThreadUsagePopover } from './ThreadUsagePopover'
import css from './TokenHud.module.css'
import { getUsage, subscribeUsage, usageScope, watchUsage, type UsageState } from './usage'

const HOVER_CLOSE_DELAY_MS = 180

function useUsage({ workspacePath, threadId, busy }: DesktopPluginComposerSurfaceContext): { usage: UsageState; scope: string | null } {
  const scope = usageScope(workspacePath, threadId)
  const connected = useConnectionStore((state) => state.status === 'connected')
  const connectionId = useConnectionStore((state) => state.connectionId)
  const busyRef = useRef(busy)
  busyRef.current = busy
  useEffect(
    () => connected && workspacePath && threadId ? watchUsage(workspacePath, threadId, busyRef.current) : undefined,
    [connected, connectionId, workspacePath, threadId]
  )
  const snapshot = useCallback(() => getUsage(scope), [scope])
  return { usage: useSyncExternalStore(subscribeUsage, snapshot, snapshot), scope }
}

function formatTokensPerSecond(value: number): string {
  return value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10)
}

function formatLatency(ms: number): string {
  const seconds = Math.max(0, ms) / 1000
  return `${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)}s`
}

function TrendChevron({ trend }: { trend: SpeedTrend }): JSX.Element {
  return (
    <svg className={css.trend} data-trend={trend} viewBox="0 0 8 8" width="8" height="8" aria-hidden="true">
      <path
        d={trend === 'up' ? 'M1.5 5.25 4 2.75l2.5 2.5' : 'M1.5 2.75 4 5.25l2.5-2.5'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function TokenHud({ context }: { context: DesktopPluginComposerSurfaceContext }): JSX.Element | null {
  const t = useT()
  const { usage, scope } = useUsage(context)
  const linkedChats = useLinkedChats(context.threadId)
  const triggerRef = useRef<HTMLDivElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [popover, setPopover] = useState<{ right: number; bottom: number } | null>(null)
  const [pinned, setPinned] = useState(false)
  const popoverOpen = popover !== null
  const followed = useFollowedUsage(linkedChats, popoverOpen)
  const countedSpeed = useCountedValue(usage.tokensPerSecond, scope)
  const speedCue = useSpeedTrend(usage.speedComparison)

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const closePopover = useCallback(() => {
    clearCloseTimer()
    setPinned(false)
    setPopover(null)
  }, [clearCloseTimer])

  const openPopover = (): void => {
    clearCloseTimer()
    const rect = triggerRef.current!.getBoundingClientRect()
    setPopover({
      right: Math.max(12, window.innerWidth - rect.right),
      bottom: Math.max(12, window.innerHeight - rect.top + 8)
    })
  }

  const scheduleClose = (): void => {
    if (pinned) return
    clearCloseTimer()
    if (linkedChats.length === 0) {
      setPopover(null)
      return
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setPopover(null)
    }, HOVER_CLOSE_DELAY_MS)
  }

  const togglePinned = (): void => {
    if (pinned) {
      closePopover()
      return
    }
    openPopover()
    setPinned(true)
  }

  useEffect(() => clearCloseTimer, [clearCloseTimer])

  useEffect(() => {
    closePopover()
  }, [scope, closePopover])

  useEffect(() => {
    if (!popoverOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closePopover()
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      closePopover()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [popoverOpen, closePopover])

  if (scope === null) return null

  const speedValue = usage.tokensPerSecond !== null
    ? formatTokensPerSecond(countedSpeed ?? usage.tokensPerSecond)
    : usage.waitingForSample || context.busy ? '…' : null
  const speedTrend = usage.tokensPerSecond !== null ? speedCue.trend : null
  const ariaParts: string[] = []
  if (speedValue !== null) {
    ariaParts.push(
      usage.tokensPerSecond !== null
        ? `${t('tokenHud.speedLabel')} ${formatTokensPerSecond(usage.tokensPerSecond)} tok/s${speedTrend === null ? '' : `, ${speedTrend === 'up' ? t('tokenHud.speedFaster') : t('tokenHud.speedSlower')}`}`
        : t('tokenHud.speedPending')
    )
  }
  if (usage.firstTokenLatencyMs !== null) {
    ariaParts.push(`${t('tokenHud.latencyLabel')} ${formatLatency(usage.firstTokenLatencyMs)}`)
  }
  if (usage.cacheHitRate !== null) ariaParts.push(`${t('tokenHud.cacheLabel')} ${Math.round(usage.cacheHitRate * 100)}%`)

  const showFollowedFallback = ariaParts.length === 0 && linkedChats.length > 0
  if (showFollowedFallback) {
    ariaParts.push(`${linkedChats.length} ${t('tokenHud.chats')}`)
  }
  if (ariaParts.length === 0) return null

  const interactive = linkedChats.length > 0
  const openChat = (chat: LinkedChatSummary): void => {
    closePopover()
    openLinkedChat(context.threadId!, chat, t)
  }
  const openUsageSettings = (): void => {
    closePopover()
    useUIStore.getState().openSettings('usage')
  }

  return (
    <>
      <div
        ref={triggerRef}
        className={css.hud}
        data-busy={context.busy ? 'true' : 'false'}
        data-interactive={interactive ? 'true' : undefined}
        data-open={popoverOpen ? 'true' : undefined}
        role={interactive ? 'button' : 'status'}
        tabIndex={interactive ? 0 : undefined}
        aria-expanded={interactive ? popoverOpen : undefined}
        aria-haspopup={interactive ? 'dialog' : undefined}
        aria-live="off"
        aria-label={`${t('tokenHud.label')}: ${ariaParts.join(', ')}`}
        onMouseEnter={openPopover}
        onMouseLeave={scheduleClose}
        onClick={interactive ? togglePinned : undefined}
        onKeyDown={interactive ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            togglePinned()
          }
        } : undefined}
      >
        {speedValue !== null ? (
          <span className={css.cell} data-metric="speed">
            <span className={css.speed}>
              {speedTrend === null ? null : <TrendChevron key={speedCue.key} trend={speedTrend} />}
              <span className={css.value}>{speedValue}</span>
            </span>
            <span>tok/s</span>
          </span>
        ) : null}
        {usage.firstTokenLatencyMs !== null ? (
          <span className={css.cell} data-metric="latency">
            <span className={css.value}>{formatLatency(usage.firstTokenLatencyMs)}</span>
            <span>{t('tokenHud.latency')}</span>
          </span>
        ) : null}
        {usage.cacheHitRate !== null ? (
          <span className={css.cell} data-metric="cache">
            <span className={css.value}>{Math.round(usage.cacheHitRate * 100)}%</span>
            <span>{t('tokenHud.cache')}</span>
          </span>
        ) : null}
        {showFollowedFallback ? (
          <span className={css.cell} data-metric="followed">
            <span className={css.value}>{linkedChats.length}</span>
            <span>{t('tokenHud.chats')}</span>
          </span>
        ) : null}
      </div>
      {popover
        ? createPortal(
            <ThreadUsagePopover
              popoverRef={popoverRef}
              usage={usage.threadUsage}
              followed={followed}
              onOpenChat={openChat}
              onOpenUsageSettings={openUsageSettings}
              onMouseEnter={clearCloseTimer}
              onMouseLeave={scheduleClose}
              style={{ right: popover.right, bottom: popover.bottom }}
            />,
            document.body
          )
        : null}
    </>
  )
}

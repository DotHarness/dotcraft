import type { DesktopPluginSurfaceProps } from '@dotcraft/plugin'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type JSX, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useFollowedChats, useFollowedUsage } from './followedUsage'
import { stringsFor } from './i18n'
import { getSettings, subscribeSettings } from './settings'
import { useCountedValue, useSpeedTrend, type SpeedTrend } from './speedTrend'
import { ThreadUsagePopover } from './ThreadUsagePopover'
import { getUsage, subscribeUsage, usageScope, watchUsage, type UsageState } from './usage'

const HOVER_CLOSE_DELAY_MS = 180

function useSettings(): ReturnType<typeof getSettings> {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings)
}

type ComposerContext = DesktopPluginSurfaceProps<'composer.status.trailing'>['context']

function useUsage({ workspacePath, threadId, busy }: ComposerContext): { usage: UsageState; scope: string | null } {
  const scope = usageScope(workspacePath, threadId)
  const busyRef = useRef(busy)
  busyRef.current = busy
  useEffect(
    () => workspacePath && threadId ? watchUsage(workspacePath, threadId, busyRef.current) : undefined,
    [workspacePath, threadId]
  )
  const snapshot = useCallback(() => getUsage(scope), [scope])
  return { usage: useSyncExternalStore(subscribeUsage, snapshot, snapshot), scope }
}

export function formatTokens(value: number): string {
  const scaled = (number: number): string => number >= 100
    ? String(Math.round(number))
    : String(Math.round(number * 10) / 10)
  if (value < 1_000) return String(Math.round(value))
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

export function formatTokensPerSecond(value: number): string {
  return value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10)
}

/** A cost too small to show a cent reads as "<$0.01" rather than "$0.00". */
export function formatCost(value: number, locale?: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return value > 0 && value < 0.01 ? `<${format.format(0.01)}` : format.format(value)
}

export function formatLatency(ms: number): string {
  const seconds = Math.max(0, ms) / 1000
  return `${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)}s`
}

function TrendChevron({ trend }: { trend: SpeedTrend }): JSX.Element {
  return (
    <svg className="token-hud-trend" data-trend={trend} viewBox="0 0 8 8" width="8" height="8" aria-hidden="true">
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

export function TokenHud({ host, context }: DesktopPluginSurfaceProps<'composer.status.trailing'>): JSX.Element | null {
  const settings = useSettings()
  const { usage, scope } = useUsage(context)
  const linkedChats = useFollowedChats(host, context.threadId)
  const strings = stringsFor(host.environment.locale)
  const triggerRef = useRef<HTMLDivElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [popover, setPopover] = useState<{ right: number; bottom: number } | null>(null)
  const [pinned, setPinned] = useState(false)
  const popoverOpen = popover !== null
  const followed = useFollowedUsage(host, linkedChats, popoverOpen)
  const countedSpeed = useCountedValue(usage.tokensPerSecond, scope)
  const speedCue = useSpeedTrend(usage.speedComparison)

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const measureAnchor = useCallback((element: HTMLElement | null): { right: number; bottom: number } | null => {
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return {
      right: Math.max(12, window.innerWidth - rect.right),
      bottom: Math.max(12, window.innerHeight - rect.top + 8)
    }
  }, [])

  const closePopover = useCallback(() => {
    clearCloseTimer()
    setPinned(false)
    setPopover(null)
  }, [clearCloseTimer])

  const openFromHover = (event: MouseEvent<HTMLDivElement>): void => {
    clearCloseTimer()
    const pos = measureAnchor(event.currentTarget)
    if (pos) setPopover(pos)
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
    if (linkedChats.length === 0) return
    clearCloseTimer()
    if (pinned) {
      setPinned(false)
      setPopover(null)
      return
    }
    const pos = measureAnchor(triggerRef.current)
    if (pos) {
      setPopover(pos)
      setPinned(true)
    }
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

  if (!settings?.visible || scope === null) return null

  const speedValue = usage.tokensPerSecond !== null
    ? formatTokensPerSecond(countedSpeed ?? usage.tokensPerSecond)
    : usage.waitingForSample || context.busy ? '…' : null
  const speedTrend = usage.tokensPerSecond !== null ? speedCue.trend : null
  const ariaParts: string[] = []
  if (speedValue !== null) {
    ariaParts.push(
      usage.tokensPerSecond !== null
        ? `${strings.speedLabel} ${formatTokensPerSecond(usage.tokensPerSecond)} tok/s${speedTrend === null ? '' : `, ${speedTrend === 'up' ? strings.speedFaster : strings.speedSlower}`}`
        : strings.speedPending
    )
  }
  if (usage.firstTokenLatencyMs !== null) {
    ariaParts.push(`${strings.latencyLabel} ${formatLatency(usage.firstTokenLatencyMs)}`)
  }
  if (usage.cacheHitRate !== null) ariaParts.push(`${strings.cacheLabel} ${Math.round(usage.cacheHitRate * 100)}%`)

  const showFollowedFallback = ariaParts.length === 0 && linkedChats.length > 0
  if (showFollowedFallback) {
    ariaParts.push(`${linkedChats.length} ${strings.followedChatsTrigger}`)
  }
  if (ariaParts.length === 0) return null

  const interactive = linkedChats.length > 0
  const openLinkedChat = context.threadId && host.linkedChats?.open
    ? (chatThreadId: string): void => {
        closePopover()
        host.linkedChats.open(context.threadId!, chatThreadId)
      }
    : undefined
  const openUsageSettings = host.navigation?.openSettingsSection
    ? (): void => {
        closePopover()
        host.navigation.openSettingsSection('usage')
      }
    : undefined

  return (
    <>
      <div
        ref={triggerRef}
        className="token-hud"
        data-busy={context.busy ? 'true' : 'false'}
        data-interactive={interactive ? 'true' : undefined}
        data-open={popoverOpen ? 'true' : undefined}
        role={interactive ? 'button' : 'status'}
        tabIndex={interactive ? 0 : undefined}
        aria-expanded={interactive ? popoverOpen : undefined}
        aria-haspopup={interactive ? 'dialog' : undefined}
        aria-live="off"
        aria-label={`${strings.hudLabel}: ${ariaParts.join(', ')}`}
        onMouseEnter={openFromHover}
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
          <span className="token-hud-cell" data-metric="speed">
            <span className="token-hud-speed">
              {speedTrend === null ? null : <TrendChevron key={speedCue.key} trend={speedTrend} />}
              <span className="token-hud-value">{speedValue}</span>
            </span>
            <span>tok/s</span>
          </span>
        ) : null}
        {usage.firstTokenLatencyMs !== null ? (
          <span className="token-hud-cell" data-metric="latency">
            <span className="token-hud-value">{formatLatency(usage.firstTokenLatencyMs)}</span>
            <span>{strings.latency}</span>
          </span>
        ) : null}
        {usage.cacheHitRate !== null ? (
          <span className="token-hud-cell" data-metric="cache">
            <span className="token-hud-value">{Math.round(usage.cacheHitRate * 100)}%</span>
            <span>{strings.cache}</span>
          </span>
        ) : null}
        {showFollowedFallback ? (
          <span className="token-hud-cell" data-metric="followed">
            <span className="token-hud-value">{linkedChats.length}</span>
            <span>{strings.followedChatsTrigger}</span>
          </span>
        ) : null}
      </div>
      {popover
        ? createPortal(
            <ThreadUsagePopover
              popoverRef={popoverRef}
              usage={usage.threadUsage}
              followed={interactive ? followed : undefined}
              strings={strings}
              formatTokens={formatTokens}
              formatCost={(value) => formatCost(value, host.environment.locale)}
              onOpenChat={openLinkedChat}
              onOpenUsageSettings={interactive ? openUsageSettings : undefined}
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

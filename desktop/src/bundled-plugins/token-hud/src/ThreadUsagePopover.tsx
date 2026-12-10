import type { CSSProperties, JSX, MouseEventHandler, RefObject } from 'react'
import type { FollowedChatUsageItem, FollowedUsageState } from './followedUsage'
import type { TokenHudStrings } from './i18n'
import type { ThreadUsageGroup, ThreadUsageSnapshot } from './usage'

const SERIES_SLOTS = 4
const MAX_VISIBLE_FOLLOWED = 6

function seriesColor(index: number): string {
  return index < SERIES_SLOTS ? `var(--chart-series-${index + 1})` : 'var(--chart-series-other)'
}

interface ModelSlice {
  label: string
  totalTokens: number
  costUsd: number | null
}

/** The server splits a thread's turns finer than the model; this readout only names the model. */
function byModel(groups: readonly ThreadUsageGroup[], strings: TokenHudStrings): ModelSlice[] {
  const totals = new Map<string, ModelSlice>()
  for (const group of groups) {
    const label = group.model ?? strings.unknownModel
    const slice = totals.get(label) ?? { label, totalTokens: 0, costUsd: null }
    slice.totalTokens += group.totalTokens
    if (group.costUsd !== null) slice.costUsd = (slice.costUsd ?? 0) + group.costUsd
    totals.set(label, slice)
  }
  return [...totals.values()]
    .filter((slice) => slice.totalTokens > 0)
    .sort((a, b) => b.totalTokens - a.totalTokens)
}

function formatShare(tokens: number, total: number): string {
  return `${Math.round(Math.min(100, (tokens / total) * 100))}%`
}

function sortFollowedItems(items: readonly FollowedChatUsageItem[]): FollowedChatUsageItem[] {
  return [...items].sort((a, b) => {
    if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
    return Number(b.chat.status === 'running') - Number(a.chat.status === 'running')
  })
}

function sumCosts(costs: readonly (number | null)[]): number | null {
  let total = 0
  let hasPrice = false
  for (const cost of costs) {
    if (cost === null) continue
    total += cost
    hasPrice = true
  }
  return hasPrice ? total : null
}

interface ThreadUsagePopoverProps {
  popoverRef?: RefObject<HTMLDivElement | null>
  usage: ThreadUsageSnapshot | null
  followed?: FollowedUsageState
  strings: TokenHudStrings
  formatTokens: (value: number) => string
  formatCost: (value: number) => string
  onOpenChat?: (chatThreadId: string) => void
  onOpenUsageSettings?: () => void
  onMouseEnter?: MouseEventHandler<HTMLDivElement>
  onMouseLeave?: MouseEventHandler<HTMLDivElement>
  style: CSSProperties
}

export function ThreadUsagePopover({
  popoverRef,
  usage,
  followed,
  strings,
  formatTokens,
  formatCost,
  onOpenChat,
  onOpenUsageSettings,
  onMouseEnter,
  onMouseLeave,
  style
}: ThreadUsagePopoverProps): JSX.Element {
  const slices = usage === null ? [] : byModel(usage.groups, strings)
  const currentTokens = usage?.totalTokens ?? 0

  if (!followed || followed.items.length === 0) {
    return (
      <div
        ref={popoverRef}
        className="token-hud-popover"
        role="dialog"
        aria-label={strings.threadUsageTitle}
        style={style}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        <div className="token-hud-popover-title">{strings.threadUsageTitle}</div>
        {usage === null || slices.length === 0 || currentTokens <= 0 ? (
          <div className="token-hud-popover-empty">{strings.threadUsageEmpty}</div>
        ) : (
          <>
            <div className="token-hud-popover-bar" aria-hidden="true">
              {slices.map((slice, index) => (
                <span
                  key={slice.label}
                  style={{ width: `${(slice.totalTokens / currentTokens) * 100}%`, background: seriesColor(index) }}
                />
              ))}
            </div>
            <ul className="token-hud-popover-rows">
              {slices.map((slice, index) => (
                <li key={slice.label}>
                  <span className="token-hud-popover-swatch" style={{ background: seriesColor(index) }} />
                  <span className="token-hud-popover-label">{slice.label}</span>
                  {slices.length > 1 ? (
                    <span className="token-hud-popover-value">
                      {`${Math.round((slice.totalTokens / currentTokens) * 100)}% · ${formatTokens(slice.totalTokens)}`}
                      {slice.costUsd === null ? '' : ` · ${formatCost(slice.costUsd)}`}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="token-hud-popover-footer">
              {`${formatTokens(currentTokens)} ${strings.total} · ${usage.turns} ${strings.turnsUnit}`}
              {usage.costUsd === null ? '' : ` · ${formatCost(usage.costUsd)}`}
            </div>
          </>
        )}
      </div>
    )
  }

  const followedItems = followed.items
  const sorted = sortFollowedItems(followedItems)
  const visible = sorted.slice(0, MAX_VISIBLE_FOLLOWED)
  const overflow = sorted.slice(MAX_VISIBLE_FOLLOWED)
  const followedTokens = followedItems.reduce((sum, item) => sum + (item.state === 'ready' ? item.totalTokens : 0), 0)
  const combinedTokens = currentTokens + followedTokens
  const combinedCost = sumCosts([usage?.costUsd ?? null, ...followedItems.map((item) => item.costUsd)])
  const overflowTokens = overflow.reduce((sum, item) => sum + (item.state === 'ready' ? item.totalTokens : 0), 0)
  const distinctProjects = new Set(followedItems.map((item) => item.chat.projectId).filter(Boolean)).size > 1

  return (
    <div
      ref={popoverRef}
      className="token-hud-popover token-hud-popover--followed"
      role="dialog"
      aria-label={strings.threadUsageTitle}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="token-hud-popover-head">
        <span className="token-hud-popover-title">{strings.threadUsageTitle}</span>
        {usage !== null && currentTokens > 0 ? (
          <span className="token-hud-popover-summary">
            {`${formatTokens(currentTokens)} · ${usage.turns} ${strings.turnsUnit}`}
            {usage.costUsd === null ? '' : ` · ${formatCost(usage.costUsd)}`}
          </span>
        ) : null}
      </div>
      {usage === null || slices.length === 0 || currentTokens <= 0 ? (
        <div className="token-hud-popover-empty">{strings.threadUsageEmpty}</div>
      ) : (
        <>
          <div className="token-hud-popover-bar" aria-hidden="true">
            {slices.map((slice, index) => (
              <span
                key={slice.label}
                style={{ width: `${(slice.totalTokens / currentTokens) * 100}%`, background: seriesColor(index) }}
              />
            ))}
          </div>
          <ul className="token-hud-popover-rows">
            {slices.map((slice, index) => (
              <li key={slice.label}>
                <span className="token-hud-popover-swatch" style={{ background: seriesColor(index) }} />
                <span className="token-hud-popover-label">{slice.label}</span>
                {slices.length > 1 ? (
                  <span className="token-hud-popover-value">
                    {`${Math.round((slice.totalTokens / currentTokens) * 100)}% · ${formatTokens(slice.totalTokens)}`}
                    {slice.costUsd === null ? '' : ` · ${formatCost(slice.costUsd)}`}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="token-hud-popover-divider" />

      <div className="token-hud-popover-head">
        <span className="token-hud-popover-section-label">{strings.followedChatsTitle}</span>
        {!followed!.loading && !followed!.failed && combinedTokens > 0 ? (
          <span className="token-hud-popover-summary">
            {strings.shareOfTotal.replace('{tokens}', formatTokens(combinedTokens))}
            {combinedCost === null ? '' : ` · ${formatCost(combinedCost)}`}
          </span>
        ) : null}
      </div>

      {followed.loading ? (
        <div className="token-hud-popover-empty">{strings.loadingUsage}</div>
      ) : followed.failed ? (
        <div className="token-hud-popover-empty">{strings.followedUsageError}</div>
      ) : (
        <>
          <ul className="token-hud-followed-list">
            {visible.map((item) => {
              const title = item.chat.title.trim() || strings.untitledChat
              const running = item.chat.status === 'running'
              const statusText = running ? strings.statusRunning : strings.statusNotRunning
              const valueText = item.state === 'loading'
                ? '…'
                : item.state === 'error'
                  ? '—'
                  : combinedTokens > 0
                    ? `${formatTokens(item.totalTokens)} · ${formatShare(item.totalTokens, combinedTokens)}`
                    : formatTokens(item.totalTokens)
              const rowTooltip = [
                title,
                item.chat.projectName || null,
                running ? strings.statusRunning : null,
                item.costUsd === null ? null : formatCost(item.costUsd)
              ].filter(Boolean).join(' · ')
              const rowContent = (
                <>
                  <span
                    className="token-hud-status-dot"
                    data-running={running ? 'true' : undefined}
                    aria-hidden="true"
                  />
                  <span className="token-hud-sr-only">{statusText}</span>
                  <span className="token-hud-followed-main">
                    <span className="token-hud-followed-title">{title}</span>
                    {distinctProjects && item.chat.projectName ? (
                      <span className="token-hud-followed-project">{item.chat.projectName}</span>
                    ) : null}
                  </span>
                  <span className="token-hud-followed-value">{valueText}</span>
                </>
              )

              return (
                <li key={`${item.chat.projectId}:${item.chat.threadId}`}>
                  {onOpenChat ? (
                    <button
                      type="button"
                      className="token-hud-followed-row token-hud-followed-row--interactive"
                      title={rowTooltip}
                      onClick={() => onOpenChat(item.chat.threadId)}
                    >
                      {rowContent}
                    </button>
                  ) : (
                    <div className="token-hud-followed-row" title={rowTooltip}>
                      {rowContent}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {overflow.length > 0 ? (
            <div className="token-hud-followed-more">
              <span>{strings.moreChats.replace('{count}', String(overflow.length))}</span>
              {combinedTokens > 0 ? (
                <span className="token-hud-followed-value">
                  {`${formatTokens(overflowTokens)} · ${formatShare(overflowTokens, combinedTokens)}`}
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      {onOpenUsageSettings ? (
        <>
          <div className="token-hud-popover-divider" />
          <button
            type="button"
            className="token-hud-popover-link"
            onClick={onOpenUsageSettings}
          >
            <span>{strings.viewAllUsage}</span>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path
                d="M4.5 2.5 8 6 4.5 9.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </>
      ) : null}
    </div>
  )
}

import type { CSSProperties, JSX, MouseEventHandler, RefObject } from 'react'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { formatCompactCount } from '../../../utils/formatCompactCount'
import { formatShare } from '../../../utils/formatShare'
import { formatUsd } from '../../../utils/formatUsd'
import type { FollowedChatUsageItem, FollowedUsageState } from './followedUsage'
import css from './ThreadUsagePopover.module.css'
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

function byModel(groups: readonly ThreadUsageGroup[], unknownModel: string): ModelSlice[] {
  const totals = new Map<string, ModelSlice>()
  for (const group of groups) {
    const label = group.model ?? unknownModel
    const slice = totals.get(label) ?? { label, totalTokens: 0, costUsd: null }
    slice.totalTokens += group.totalTokens
    slice.costUsd = sumCosts([slice.costUsd, group.costUsd])
    totals.set(label, slice)
  }
  return [...totals.values()]
    .filter((slice) => slice.totalTokens > 0)
    .sort((a, b) => b.totalTokens - a.totalTokens)
}

function sortFollowedItems(items: readonly FollowedChatUsageItem[]): FollowedChatUsageItem[] {
  return [...items].sort((a, b) => {
    if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
    return Number(b.chat.status === 'running') - Number(a.chat.status === 'running')
  })
}

function sumCosts(costs: readonly (number | null)[]): number | null {
  return costs.reduce((total, cost) => (cost === null ? total : (total ?? 0) + cost), null)
}

function Figures({ tokens, costUsd }: { tokens: string; costUsd: number | null }): JSX.Element {
  const locale = useLocale()
  return (
    <>
      <span className={css.tokens}>{tokens}</span>
      <span className={css.cost}>{costUsd === null ? null : formatUsd(costUsd, locale)}</span>
    </>
  )
}

function ThreadUsage({ usage }: { usage: ThreadUsageSnapshot | null }): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const slices = usage === null ? [] : byModel(usage.groups, t('tokenHud.usage.unknownModel'))
  const total = usage?.totalTokens ?? 0
  const measured = usage !== null && slices.length > 0 && total > 0
  return (
    <section>
      <header className={css.head}>
        <span className={css.title}>{t('tokenHud.usage.title')}</span>
        {measured && slices.length === 1 ? <span className={css.model} title={slices[0].label}>{slices[0].label}</span> : null}
      </header>
      {measured ? (
        <>
          <dl className={css.totals}>
            <div>
              <dt>{t('tokenHud.usage.tokens')}</dt>
              <dd>{formatCompactCount(total)}</dd>
            </div>
            <div>
              <dt>{t('tokenHud.usage.turns')}</dt>
              <dd>{usage.turns}</dd>
            </div>
            {usage.costUsd === null ? null : (
              <div>
                <dt>{t('tokenHud.usage.cost')}</dt>
                <dd>{formatUsd(usage.costUsd, locale)}</dd>
              </div>
            )}
          </dl>
          {slices.length > 1 ? (
            <>
              <div className={css.bar} aria-hidden="true">
                {slices.map((slice, index) => (
                  <span
                    key={slice.label}
                    style={{ width: `${(slice.totalTokens / total) * 100}%`, background: seriesColor(index) }}
                  />
                ))}
              </div>
              <ul className={css.models}>
                {slices.map((slice, index) => (
                  <li key={slice.label} className={css.row}>
                    <span className={css.swatch} style={{ background: seriesColor(index) }} />
                    <span className={css.label} title={slice.label}>{slice.label}</span>
                    <span className={css.share}>{formatShare(slice.totalTokens, total)}</span>
                    <Figures tokens={formatCompactCount(slice.totalTokens)} costUsd={slice.costUsd} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : (
        <div className={css.empty}>{t('tokenHud.usage.empty')}</div>
      )}
    </section>
  )
}

function followedTokens(item: FollowedChatUsageItem): string {
  if (item.state === 'loading') return '…'
  return item.state === 'error' ? '—' : formatCompactCount(item.totalTokens)
}

interface FollowedUsageProps {
  usage: ThreadUsageSnapshot | null
  followed: FollowedUsageState
  onOpenChat: (chat: FollowedChatUsageItem['chat']) => void
}

function FollowedUsage({ usage, followed, onOpenChat }: FollowedUsageProps): JSX.Element {
  const t = useT()
  const sorted = sortFollowedItems(followed.items)
  const visible = sorted.slice(0, MAX_VISIBLE_FOLLOWED)
  const overflow = sorted.slice(MAX_VISIBLE_FOLLOWED)
  const tokensOf = (items: readonly FollowedChatUsageItem[]): number => items.reduce((sum, item) => sum + item.totalTokens, 0)
  const allTokens = (usage?.totalTokens ?? 0) + tokensOf(sorted)
  const severalProjects = new Set(sorted.map((item) => item.chat.projectId)).size > 1
  return (
    <section className={css.section}>
      <div className={css.sectionTitle}>{t('tokenHud.followed.title')}</div>
      {followed.loading ? (
        <div className={css.empty}>{t('tokenHud.followed.loading')}</div>
      ) : followed.failed ? (
        <div className={css.empty}>{t('tokenHud.followed.loadFailed')}</div>
      ) : (
        <div className={css.chats}>
          {visible.map((item) => {
            const { chat } = item
            const title = chat.title.trim() || t('tokenHud.followed.untitled')
            const running = chat.status === 'running'
            return (
              <button
                key={`${chat.projectId}:${chat.threadId}`}
                type="button"
                className={`${css.row} ${css.chat}`}
                title={title}
                onClick={() => onOpenChat(chat)}
              >
                <span className={css.dot} data-running={running ? 'true' : undefined} aria-hidden="true" />
                <span className={css.chatName}>
                  <span className={css.srOnly}>{t(running ? 'tokenHud.followed.running' : 'tokenHud.followed.notRunning')}</span>
                  <span className={css.label}>{title}</span>
                  {severalProjects && chat.projectName ? <span className={css.project}>{chat.projectName}</span> : null}
                </span>
                <Figures tokens={followedTokens(item)} costUsd={item.costUsd} />
              </button>
            )
          })}
          {overflow.length > 0 ? (
            <div className={`${css.row} ${css.more}`}>
              <span className={css.wideLabel}>{t('tokenHud.followed.more', { count: overflow.length })}</span>
              <Figures tokens={formatCompactCount(tokensOf(overflow))} costUsd={sumCosts(overflow.map((item) => item.costUsd))} />
            </div>
          ) : null}
          <div className={`${css.row} ${css.total}`}>
            <span className={css.wideLabel}>{t('tokenHud.followed.total')}</span>
            <Figures
              tokens={formatCompactCount(allTokens)}
              costUsd={sumCosts([usage?.costUsd ?? null, ...sorted.map((item) => item.costUsd)])}
            />
          </div>
        </div>
      )}
    </section>
  )
}

interface ThreadUsagePopoverProps {
  popoverRef: RefObject<HTMLDivElement | null>
  usage: ThreadUsageSnapshot | null
  followed: FollowedUsageState
  onOpenChat: (chat: FollowedChatUsageItem['chat']) => void
  onOpenUsageSettings: () => void
  onMouseEnter: MouseEventHandler<HTMLDivElement>
  onMouseLeave: MouseEventHandler<HTMLDivElement>
  style: CSSProperties
}

export function ThreadUsagePopover({
  popoverRef,
  usage,
  followed,
  onOpenChat,
  onOpenUsageSettings,
  onMouseEnter,
  onMouseLeave,
  style
}: ThreadUsagePopoverProps): JSX.Element {
  const t = useT()
  const interactive = followed.items.length > 0
  return (
    <div
      ref={popoverRef}
      className={css.popover}
      data-interactive={interactive ? 'true' : undefined}
      role="dialog"
      aria-label={t('tokenHud.usage.title')}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <ThreadUsage usage={usage} />
      {interactive ? (
        <>
          <FollowedUsage usage={usage} followed={followed} onOpenChat={onOpenChat} />
          <div className={css.section}>
            <button type="button" className={css.link} onClick={onOpenUsageSettings}>
              <span>{t('tokenHud.usage.viewAll')}</span>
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
          </div>
        </>
      ) : null}
    </div>
  )
}

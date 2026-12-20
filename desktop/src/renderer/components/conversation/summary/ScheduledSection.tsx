import { CirclePause, CirclePlay, Clock, Play, Trash2 } from 'lucide-react'
import { useState, type JSX } from 'react'
import type { MessageKey } from '../../../../shared/locales'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { useIsHeldTask } from '../../../stores/ownedThreadsStore'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { useConfirmDialog } from '../../ui/ConfirmDialog'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../../ui/ContextMenu'
import type { SummaryAutomation } from './feed'
import { deleteSummaryAutomation, runSummaryAutomation, setSummaryAutomationPaused } from './store'
import type { SummaryServices } from './summaryServices'
import { GLYPH, Section } from './SummaryRows'

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

export function formatNextRun(nextRunAt: string, locale: string, now: Date = new Date()): string | null {
  const at = new Date(nextRunAt)
  if (Number.isNaN(at.getTime())) return null
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
  const sameDay = at.toDateString() === now.toDateString()
  const withinWeek = at.getTime() - now.getTime() < 6 * 24 * 60 * 60 * 1000
  const options: Intl.DateTimeFormatOptions = sameDay
    ? time
    : withinWeek
      ? { weekday: 'short', ...time }
      : { month: 'short', day: 'numeric', ...time }
  return new Intl.DateTimeFormat(locale, options).format(at)
}

export function formatScheduledNextRunTooltip(
  nextRunAt: string | null,
  locale: string,
  t: Translate,
  now: Date = new Date()
): string {
  if (!nextRunAt) return t('summary.scheduled.notScheduled')
  const at = new Date(nextRunAt)
  if (Number.isNaN(at.getTime())) return t('summary.scheduled.notScheduled')
  const startOfAt = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
  const startOfNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const dayDiff = Math.round((startOfAt - startOfNow) / 86_400_000)
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at)
  if (dayDiff === 0) return t('summary.scheduled.todayAt', { time })
  if (dayDiff === 1) return t('summary.scheduled.tomorrowAt', { time })
  if (dayDiff > 1 && dayDiff < 7) {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(at)
    return t('summary.scheduled.weekdayAt', { weekday, time })
  }
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at)
}

export function formatCompactSchedule(
  automation: SummaryAutomation,
  locale: string,
  t: Translate,
  now: Date = new Date()
): string | null {
  const schedule = automation.schedule
  if (!schedule) return automation.nextRunAt ? formatNextRun(automation.nextRunAt, locale, now) : null
  if (schedule.kind === 'at') {
    const at = automation.nextRunAt ?? schedule.at ?? null
    return at ? formatNextRun(at, locale, now) : t('automation.schedule.at')
  }
  if (schedule.kind === 'every') {
    const everyMs = schedule.everyMs ?? 0
    if (everyMs >= 3_600_000 && everyMs % 3_600_000 === 0) {
      const hours = everyMs / 3_600_000
      return hours === 1 ? t('summary.scheduled.hourly') : t('summary.scheduled.everyHours', { hours })
    }
    if (everyMs > 0) {
      return t('summary.scheduled.everyMinutes', { minutes: Math.max(1, Math.round(everyMs / 60_000)) })
    }
    return t('automation.schedule.every')
  }
  const time = `${String(schedule.hour ?? 0).padStart(2, '0')}:${String(schedule.minute ?? 0).padStart(2, '0')}`
  if (schedule.kind === 'weekly') {
    const days = (schedule.days ?? []).map((day) => t(`automation.day.${day}` as MessageKey)).join(', ')
    return `${days || t('automation.schedule.weekly')} · ${time}`
  }
  if (schedule.kind === 'daily' || schedule.kind === 'weekdays') {
    return `${t(`automation.schedule.${schedule.kind}` as MessageKey)} · ${time}`
  }
  return automation.nextRunAt ? formatNextRun(automation.nextRunAt, locale, now) : null
}

function ScheduledRow({
  services,
  threadId,
  automation
}: {
  services: SummaryServices
  threadId: string
  automation: SummaryAutomation
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const confirm = useConfirmDialog()
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  const [busy, setBusy] = useState(false)

  const held = useIsHeldTask(automation.id)
  const completed = automation.status === 'completed'
  const scheduleText = formatCompactSchedule(automation, locale, t)
  const pausedText = t(held ? 'automation.onHold' : 'summary.paused')
  const metaText = automation.paused
    ? pausedText
    : completed
      ? t('automation.status.completed')
      : scheduleText ?? undefined

  const tooltipDetail = automation.paused
    ? (scheduleText ? `${pausedText} · ${scheduleText}` : pausedText)
    : completed
      ? t('automation.status.completed')
      : t('summary.scheduled.nextRun', { time: formatScheduledNextRunTooltip(automation.nextRunAt, locale, t) })

  const runAction = async (action: () => Promise<void>, failureKey: MessageKey): Promise<void> => {
    setBusy(true)
    try {
      await action()
    } catch {
      services.ui.showError(t(failureKey))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (): Promise<void> => {
    const confirmed = await confirm({
      title: automation.name,
      message: t('automation.deleteHint'),
      confirmLabel: t('automation.delete'),
      cancelLabel: t('common.cancel'),
      danger: true
    })
    if (!confirmed) return
    await runAction(() => deleteSummaryAutomation(services, threadId, automation.id), 'summary.scheduled.deleteFailed')
  }

  const menuItems: ContextMenuEntry[] = [
    ...(!completed ? [
      {
        label: t('automation.runNow'),
        icon: <Play size={15} aria-hidden="true" />,
        disabled: busy,
        onClick: () => void runAction(() => runSummaryAutomation(services, threadId, automation.id), 'summary.scheduled.runFailed')
      },
      {
        label: t(automation.paused ? 'automation.resume' : 'automation.pause'),
        icon: automation.paused ? <CirclePlay size={15} aria-hidden="true" /> : <CirclePause size={15} aria-hidden="true" />,
        disabled: busy || held,
        title: held ? t('automation.onHoldHint') : undefined,
        onClick: () => void runAction(
          () => setSummaryAutomationPaused(services, threadId, automation.id, !automation.paused),
          'summary.scheduled.updateFailed'
        )
      },
      { type: 'separator' as const }
    ] : []),
    {
      label: t('automation.delete'),
      icon: <Trash2 size={15} aria-hidden="true" />,
      danger: true,
      disabled: busy,
      onClick: () => void handleDelete()
    }
  ]

  return (
    <li>
      <ActionTooltip
        label={menu ? '' : automation.name}
        detail={menu ? undefined : tooltipDetail}
        wrapperClassName="conversation-summary-row__tooltip-anchor"
      >
        <button
          type="button"
          className="conversation-summary-row conversation-summary-row--action"
          data-muted={automation.paused || completed || undefined}
          onClick={() => services.navigation.openAutomation(automation.id, automation.name)}
          onContextMenu={(event) => {
            event.preventDefault()
            setMenu({ x: event.clientX, y: event.clientY })
          }}
        >
          <span className="conversation-summary-row__leading" aria-hidden="true">
            <Clock {...GLYPH} />
          </span>
          <span className="conversation-summary-row__label">{automation.name}</span>
          {metaText ? (
            <span className="conversation-summary-row__meta conversation-summary-row__meta--truncate">
              {metaText}
            </span>
          ) : null}
        </button>
      </ActionTooltip>
      {menu ? <ContextMenu position={menu} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </li>
  )
}

export function ScheduledSection({
  services,
  threadId,
  automations
}: {
  services: SummaryServices
  threadId: string
  automations: readonly SummaryAutomation[]
}): JSX.Element | null {
  const t = useT()
  if (automations.length === 0) return null
  return (
    <Section sectionKey="scheduled" title={t('summary.scheduled')} count={automations.length}>
      {automations.map((automation) => (
        <ScheduledRow key={automation.id} services={services} threadId={threadId} automation={automation} />
      ))}
    </Section>
  )
}

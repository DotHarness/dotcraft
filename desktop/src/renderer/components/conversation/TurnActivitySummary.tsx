import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { anchorTurnActivity } from './turnActivityAnchor'
import { getActivityElapsedMs, type TaskWake, type TurnActivityStatus } from './turnActivityModel'
import { useLocale } from '../../contexts/LocaleContext'
import { translate } from '../../../shared/locales'
import { turnStopKey, useTurnStopStore } from '../../stores/turnStopStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { useTurnActivityDisclosureStore } from '../../stores/turnActivityDisclosureStore'
import { useToolCallRevealTarget } from '../../stores/toolCallRevealStore'
import { canOpenBackgroundTask, openBackgroundTask } from '../../utils/backgroundTaskNavigation'
import { customBackgroundTaskKind } from '../../utils/visibleUserMessage'
import { useDesktopPluginBackgroundTaskPresenter } from '../../plugins/desktopPluginBackgroundTasks'
import { DisclosureChevron } from '../ui/DisclosureChevron'
import { ActionTooltip } from '../ui/ActionTooltip'
import { RobotAvatar } from '../agents/RobotAvatar'
import { useSubAgentLookup } from '../../hooks/useSubAgentLookup'
import { findSubAgentChild } from '../../utils/subAgentIdentity'
import { settledSubAgentWake, taskWakeLabel, taskWakeShowLabel } from './taskWakeDisplay'
import { TaskWakeIcon } from './TaskWakeIcon'
import styles from './TurnActivitySummary.module.css'

export interface TurnActivityDisclosureState {
  open: boolean
  expanded: boolean
  mounted: boolean
}

export function TurnActivityFold({
  open,
  mounted,
  children
}: {
  open: boolean
  mounted: boolean
  children: ReactNode
}): JSX.Element {
  const body = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(open)
  useLayoutEffect(() => {
    if (wasOpen.current && !open) {
      body.current?.dispatchEvent(new Event('dc-turn-collapse', { bubbles: true }))
    }
    wasOpen.current = open
  }, [open])

  return (
    <div ref={body} className={styles.body} data-open={open ? 'true' : undefined} inert={!open}>
      <div className={styles.bodyContent}>{mounted ? children : null}</div>
    </div>
  )
}

interface TurnActivitySummaryProps {
  status: TurnActivityStatus
  collapsible?: boolean
  children?: ReactNode | ((state: { open: boolean; expanded: boolean }) => ReactNode)
  renderBody?: (state: TurnActivityDisclosureState) => ReactNode
  threadId: string
  turnId: string
  startedAt?: string
  completedAt?: string
  taskWake?: TaskWake | null
  subAgentThreadId?: string
  responseTurnIds?: readonly string[]
}

export function TurnActivitySummary(props: TurnActivitySummaryProps): JSX.Element {
  return props.taskWake?.kind === 'subagent'
    ? <SubAgentTurnActivitySummary {...props} />
    : <TurnActivitySummaryContent {...props} />
}

function SubAgentTurnActivitySummary(props: TurnActivitySummaryProps): JSX.Element {
  const { lookup } = useSubAgentLookup(props.threadId)
  const child = findSubAgentChild(lookup, null, props.taskWake?.taskId, 'tree')
  return <TurnActivitySummaryContent {...props} taskWake={props.taskWake && settledSubAgentWake(props.taskWake, child)}
    subAgentThreadId={child?.childThreadId} />
}

function TurnActivitySummaryContent({ threadId, turnId, startedAt, completedAt, status, collapsible = false, taskWake, subAgentThreadId, responseTurnIds, children, renderBody }: TurnActivitySummaryProps): JSX.Element {
  const locale = useLocale()
  const byUser = useTurnStopStore(state => state.requested.has(turnStopKey(threadId, turnId)))
  const projectKey = useWorkspaceProjectsStore((state) => state.foregroundProjectId)
  const workspacePath = useConversationStore((state) => state.workspacePath)
  const identity = JSON.stringify([projectKey || workspacePath, threadId, responseTurnIds?.[0] ?? turnId])
  const expanded = useTurnActivityDisclosureStore((state) => state.expanded.get(identity) ?? false)
  const setExpanded = (value: boolean): void => useTurnActivityDisclosureStore.getState().setExpanded(identity, value)
  const [now, setNow] = useState(() => Date.now())
  const stopAnchor = useRef<(() => void) | undefined>(undefined)
  useLayoutEffect(() => () => stopAnchor.current?.(), [identity])
  const open = !collapsible || expanded
  const revealNonce = useToolCallRevealTarget((target) =>
    target.threadId === threadId && (target.turnId === turnId || responseTurnIds?.includes(target.turnId)) ? target.nonce : null)
  const mounted = useRef({ identity, body: open })
  if (mounted.current.identity !== identity) mounted.current = { identity, body: open }
  if (open) mounted.current.body = true

  useEffect(() => {
    if (status !== 'working' || completedAt || !startedAt || !Number.isFinite(Date.parse(startedAt))) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [status, startedAt, completedAt])

  useEffect(() => {
    if (revealNonce != null) useTurnActivityDisclosureStore.getState().setExpanded(identity, true)
  }, [identity, revealNonce])
  const elapsed = getActivityElapsedMs(startedAt, completedAt ?? (status === 'working' ? new Date(now).toISOString() : undefined))
  const key = status === 'stopped' ? byUser ? 'conversation.stopped' : 'conversation.interrupted'
    : status === 'working' ? 'conversation.working' : 'conversation.worked'
  const hasDuration = elapsed != null && (status !== 'working' || elapsed >= 1000)
  const label = translate(locale, hasDuration ? `${key}${status === 'stopped' ? 'After' : 'For'}` : key,
    { duration: elapsed == null ? '' : formatActivityDuration(elapsed, locale, status === 'working') })
  const presenter = useDesktopPluginBackgroundTaskPresenter(customBackgroundTaskKind(taskWake?.kind))
  const origin = taskWake ? taskWakeLabel(locale, taskWake, { threadId, presenter }) : null
  const accessibleName = origin ? `${label} · ${origin}` : undefined
  const labelContent = origin
    ? <ActionTooltip label={origin} multiline><span>{label}</span></ActionTooltip>
    : <span>{label}</span>
  const taskId = taskWake?.taskId
  const canOpen = taskWake ? canOpenBackgroundTask(taskWake.kind, taskId, presenter) : false
  const originButton = taskWake && origin ? (
    <ActionTooltip label={origin} multiline>
      <button
        type="button"
        className={styles.originButton}
        aria-label={taskWakeShowLabel(locale, taskWake.kind)}
        disabled={!canOpen}
        onClick={() => { if (canOpen && taskId) openBackgroundTask(threadId, taskWake.kind, taskId, translate(locale, 'workflow.tab'), subAgentThreadId, { label: taskWake.label, status: taskWake.status, presenter }) }}
      >
        {taskWake.kind === 'subagent' && taskWake.label
          ? <RobotAvatar name={taskWake.label} size={14} />
          : <TaskWakeIcon kind={taskWake.kind} presenter={presenter} size={13} strokeWidth={1.8} />}
      </button>
    </ActionTooltip>
  ) : null

  const hasContent = Boolean(renderBody ?? children)
  return <div className={styles.summary}>
    {collapsible && hasContent ? (
      <div className={styles.header}>
        {originButton}
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={expanded}
          aria-label={accessibleName}
          onClick={(event) => {
            stopAnchor.current = anchorTurnActivity(event.currentTarget)
            setExpanded(!expanded)
          }}
        >
          {labelContent}
          <span className={styles.chevron} aria-hidden><DisclosureChevron expanded={expanded} /></span>
        </button>
      </div>
    ) : (
      <div className={styles.header} role="status" aria-label={accessibleName}>{originButton}{labelContent}</div>
    )}
    {renderBody ? (
      renderBody({ open, expanded, mounted: mounted.current.body })
    ) : children ? (
      <TurnActivityFold open={open} mounted={mounted.current.body}>
        {typeof children === 'function' ? children({ open, expanded }) : children}
      </TurnActivityFold>
    ) : null}
  </div>
}

function formatActivityDuration(elapsed: number, locale: string, live: boolean): string {
  const seconds = Math.floor(elapsed / 1000)
  const units: Array<[string, number]> = [
    ['hour', Math.floor(seconds / 3600)],
    ['minute', Math.floor(seconds % 3600 / 60)],
    ['second', seconds % 60]
  ]
  const lead = units.findIndex(([, value]) => value > 0)
  const shown = live
    ? units.slice(lead === -1 ? 2 : lead)
    : units.filter(([unit, value]) => value > 0 || (unit === 'second' && seconds === 0))
  return shown
    .map(([unit, value], index) => new Intl.NumberFormat(locale, {
      style: 'unit',
      unit,
      unitDisplay: 'narrow',
      minimumIntegerDigits: live && index > 0 ? 2 : 1
    }).format(value))
    .join(' ')
}

import { Square, Workflow } from 'lucide-react'
import { TerminalGlyph } from '../../ui/TerminalGlyph'
import { useEffect, useRef, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { IconButton } from '../../ui/IconButton'
import { Spinner } from '../../ui/Spinner'
import { formatDurationShort } from '../../../utils/formatDurationShort'
import { formatShellCommandSummary } from '../../../utils/toolCallDisplay'
import { useDesktopPluginBackgroundTaskPresenter } from '../../../plugins/desktopPluginBackgroundTasks'
import { openBackgroundTask, type BackgroundTaskKind } from '../../../utils/backgroundTaskNavigation'
import { TaskWakeIcon } from '../TaskWakeIcon'
import type { SummaryCustomTask, SummaryTerminal, SummaryWorkflow } from './feed'
import type { SummaryServices } from './summaryServices'
import { GLYPH, Row, Section } from './SummaryRows'
import { stopSummaryCustomTask, stopSummaryTerminal, stopSummaryWorkflow } from './store'
import { useSubAgentTaskTree } from '../../../hooks/useSubAgentTaskTree'
import { stopSubAgentCustomTask, stopSubAgentTerminal, stopSubAgentWorkflow } from '../../../stores/subAgentTaskActivity'
import { openSubAgent } from '../../../utils/subAgentNavigation'

const STOP_GLYPH = { size: 14, strokeWidth: 1.75 } as const

function StopButton({ label, busy, disabled, onClick }: {
  label: string
  busy: boolean
  disabled: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <IconButton
      size={24}
      icon={busy ? <Spinner size={14} /> : <Square {...STOP_GLYPH} />}
      label={label}
      tooltipLabel={label}
      disabled={disabled}
      aria-busy={busy || undefined}
      onClick={onClick}
    />
  )
}

function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  return now
}

function elapsed(startedAt: string | null, now: number): string | undefined {
  const start = Date.parse(startedAt ?? '')
  return Number.isFinite(start) ? formatDurationShort(now - start) : undefined
}

function customTaskKey(ownerThreadId: string, taskId: string): string {
  return `${ownerThreadId}\0${taskId}`
}

function CustomTaskRow({ services, threadId, task, now, stopping, onStop }: {
  services: SummaryServices
  threadId: string
  task: SummaryCustomTask & { ownerThreadId: string }
  now: number
  stopping: string | null
  onStop: () => void
}): JSX.Element {
  const t = useT()
  const presenter = useDesktopPluginBackgroundTaskPresenter(task.kind)
  const triggerKind: BackgroundTaskKind = `task:${task.kind}`
  const label = task.label || task.displayName
  const isStopping = stopping === customTaskKey(task.ownerThreadId, task.taskId) || task.status === 'stopping'
  const onClick = task.ownerThreadId !== threadId
    ? () => openSubAgent(threadId, task.ownerThreadId)
    : presenter?.open
      ? () => openBackgroundTask(threadId, triggerKind, task.taskId, label, undefined, {
          label,
          status: task.status,
          presenter
        })
      : task.callId
        ? () => services.navigation.revealToolCall(threadId, task.callId!)
        : undefined
  return (
    <Row
      leading={<TaskWakeIcon kind={triggerKind} presenter={presenter} {...GLYPH} />}
      label={label}
      title={label}
      meta={elapsed(task.startedAt, now)}
      onClick={onClick}
      trailing={(
        <StopButton
          label={t('summary.stopBackgroundTask')}
          busy={isStopping}
          disabled={stopping !== null || task.status === 'stopping'}
          onClick={onStop}
        />
      )}
    />
  )
}

export function BackgroundTasksSection({ services, threadId, terminals: ownTerminals, workflows: ownWorkflows, customTasks: ownCustomTasks = [], workflowCalls }: {
  services: SummaryServices
  threadId: string
  terminals: readonly SummaryTerminal[]
  workflows: readonly SummaryWorkflow[]
  customTasks?: readonly SummaryCustomTask[]
  workflowCalls: ReadonlyMap<string, string>
}): JSX.Element | null {
  const t = useT()
  const { owners } = useSubAgentTaskTree(threadId)
  const terminals = [
    ...ownTerminals.map(terminal => ({ ...terminal, ownerThreadId: threadId })),
    ...owners.flatMap(owner => owner.terminals.map(terminal => ({ ...terminal, ownerThreadId: owner.threadId })))
  ]
  const workflows = [
    ...ownWorkflows.map(workflow => ({ ...workflow, ownerThreadId: threadId })),
    ...owners.flatMap(owner => owner.workflows.map(workflow => ({ ...workflow, ownerThreadId: owner.threadId })))
  ]
  const customTasks = [
    ...ownCustomTasks.map(task => ({ ...task, ownerThreadId: threadId })),
    ...owners.flatMap(owner => owner.customTasks.map(task => ({ ...task, ownerThreadId: owner.threadId })))
  ]
  const [stopping, setStopping] = useState<string | null>(null)
  const operation = useRef<symbol | null>(null)
  const scope = services.appServer.connectionKey()
  useEffect(() => {
    operation.current = null
    setStopping(null)
    return () => { operation.current = null }
  }, [services, threadId, scope])
  const now = useNow(terminals.length > 0 || workflows.length > 0 || customTasks.length > 0)
  if (terminals.length === 0 && workflows.length === 0 && customTasks.length === 0) return null

  const settle = async (id: string, work: () => Promise<unknown>, failure: string): Promise<void> => {
    if (operation.current !== null) return
    const token = Symbol()
    operation.current = token
    const current = (): boolean => token === operation.current && scope === services.appServer.connectionKey()
    setStopping(id)
    try {
      await work()
    } catch {
      if (current()) services.ui.showError(failure)
    } finally {
      if (current()) {
        operation.current = null
        setStopping(null)
      }
    }
  }
  const stopTerminal = (ownerThreadId: string, sessionId: string): void => void settle(
    sessionId,
    () => ownerThreadId === threadId ? stopSummaryTerminal(services, threadId, sessionId) : stopSubAgentTerminal(ownerThreadId, sessionId),
    t('summary.stopBackgroundTerminalFailed')
  )
  const stopWorkflow = (ownerThreadId: string, runId: string): void => void settle(
    runId,
    () => ownerThreadId === threadId ? stopSummaryWorkflow(services, threadId, runId) : stopSubAgentWorkflow(ownerThreadId, runId),
    t('summary.stopWorkflowFailed')
  )
  const stopCustomTask = (ownerThreadId: string, taskId: string): void => void settle(
    customTaskKey(ownerThreadId, taskId),
    () => ownerThreadId === threadId ? stopSummaryCustomTask(services, threadId, taskId) : stopSubAgentCustomTask(ownerThreadId, taskId),
    t('summary.stopBackgroundTaskFailed')
  )
  const reveal = (ownerThreadId: string, callId: string | null | undefined): (() => void) | undefined =>
    ownerThreadId !== threadId ? () => openSubAgent(threadId, ownerThreadId)
      : callId ? () => services.navigation.revealToolCall(threadId, callId) : undefined

  return (
    <Section sectionKey="background-tasks" title={t('summary.backgroundTasks')} count={workflows.length + terminals.length + customTasks.length}>
      {workflows.map((workflow) => (
        <Row
          key={workflow.runId}
          leading={<Workflow {...GLYPH} />}
          label={workflow.name}
          meta={workflow.paused ? t('summary.paused') : elapsed(workflow.startedAt, now)}
          title={workflow.name}
          onClick={reveal(workflow.ownerThreadId, workflowCalls.get(workflow.runId))}
          trailing={(
            <StopButton
              label={t('summary.stopWorkflow')}
              busy={stopping === workflow.runId}
              disabled={stopping !== null}
              onClick={() => stopWorkflow(workflow.ownerThreadId, workflow.runId)}
            />
          )}
        />
      ))}
      {terminals.map((terminal) => {
        const commandLabel = formatShellCommandSummary(terminal.command)
        return (
          <Row
            key={terminal.sessionId}
            leading={<TerminalGlyph {...GLYPH} />}
            label={commandLabel || t('summary.backgroundTerminal')}
            title={terminal.command || undefined}
            meta={elapsed(terminal.startedAt, now)}
            onClick={reveal(terminal.ownerThreadId, terminal.callId)}
            trailing={(
              <StopButton
                label={t('summary.stopBackgroundTerminal')}
                busy={stopping === terminal.sessionId}
                disabled={stopping !== null}
                onClick={() => stopTerminal(terminal.ownerThreadId, terminal.sessionId)}
              />
            )}
          />
        )
      })}
      {customTasks.map((task) => (
        <CustomTaskRow
          key={customTaskKey(task.ownerThreadId, task.taskId)}
          services={services}
          threadId={threadId}
          task={task}
          now={now}
          stopping={stopping}
          onStop={() => stopCustomTask(task.ownerThreadId, task.taskId)}
        />
      ))}
    </Section>
  )
}

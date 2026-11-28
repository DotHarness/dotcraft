import type { DesktopPluginBackgroundTaskPresenter } from '@dotcraft/plugin'
import { translate, type AppLocale } from '../../shared/locales'
import type { ConversationItem } from '../types/conversation'
import { parseToolResultObject } from './toolCallDisplay'
import { resolveCoreToolRenderPlan } from './toolRendererRegistry'

type BuiltInTaskKind = 'shell' | 'agent' | 'workflow'

const TASK_STOP_KEYS: Record<BuiltInTaskKind, { stopped: string; stopping: string }> = {
  shell: { stopped: 'toolCall.taskStop.stoppedTerminal', stopping: 'toolCall.taskStop.stoppingTerminal' },
  agent: { stopped: 'toolCall.taskStop.stoppedSubagent', stopping: 'toolCall.taskStop.stoppingSubagent' },
  workflow: { stopped: 'toolCall.taskStop.stoppedWorkflow', stopping: 'toolCall.taskStop.stoppingWorkflow' }
}

const GENERIC_TASK_STOP_KEYS = {
  stopped: 'toolCall.taskStop.stoppedTask',
  stopping: 'toolCall.taskStop.stoppingTask'
}

export interface TaskStopDisplay {
  kind: string
  taskId: string | null
  label: string | null
  stopping: boolean
}

export function isBuiltInTaskKind(value: unknown): value is BuiltInTaskKind {
  return value === 'shell' || value === 'agent' || value === 'workflow'
}

export function getTaskStopDisplay(item: ConversationItem, running: boolean): TaskStopDisplay | null {
  const plan = resolveCoreToolRenderPlan(item)
  if (plan?.family !== 'task' || (!running && item.success === false)) return null
  const result = running ? undefined : parseToolResultObject(item.result)
  const taskId = getString(result?.taskId) ?? getString(item.arguments?.taskId)
  const kind = getString(plan.options.kind) ?? getString(result?.kind) ?? kindOfTaskId(taskId ?? '')
  return {
    kind,
    taskId,
    label: getString(result?.label),
    stopping: running || result?.status === 'stopping'
  }
}

export function formatTaskStopLabel(
  display: TaskStopDisplay,
  locale: AppLocale,
  presenter?: DesktopPluginBackgroundTaskPresenter
): string {
  if (!isBuiltInTaskKind(display.kind) && presenter?.formatStopLabel) {
    try {
      const formatted = presenter.formatStopLabel({
        kind: display.kind,
        taskId: display.taskId,
        label: display.label,
        stopping: display.stopping,
        locale
      })
      if (formatted && formatted.trim()) return formatted.trim()
    } catch (error) {
      console.error(`Background task presenter for "${display.kind}" failed to format stop label:`, error)
    }
  }
  const keys = isBuiltInTaskKind(display.kind) ? TASK_STOP_KEYS[display.kind] : GENERIC_TASK_STOP_KEYS
  const key = display.stopping ? keys.stopping : keys.stopped
  return display.label ? translate(locale, key, { label: display.label }) : translate(locale, `${key}Generic`)
}

export function formatTaskStopRunningLabel(taskId: string | null, locale: AppLocale): string {
  const kind = kindOfTaskId(taskId ?? '')
  const keys = isBuiltInTaskKind(kind) ? TASK_STOP_KEYS[kind] : GENERIC_TASK_STOP_KEYS
  return translate(locale, `${keys.stopping}Generic`)
}

function kindOfTaskId(taskId: string): string {
  if (taskId.startsWith('term_')) return 'shell'
  if (taskId.startsWith('run_')) return 'workflow'
  if (taskId.startsWith('/root')) return 'agent'
  return 'task'
}

function getString(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null
}

import { Bot, Cog, GitPullRequest, MessageSquareText, Workflow } from 'lucide-react'
import type { DesktopPluginBackgroundTaskPresenter, DesktopPluginIconComponent } from '@dotcraft/plugin'
import { TerminalGlyph } from '../ui/TerminalGlyph'
import { translate } from '../../../shared/locales'
import type { AppLocale } from '../../../shared/locales/types'
import type { ChildWorkingSources } from '../../stores/subAgentStore'
import { subAgentEndingOutcome } from '../../utils/subAgentEndingDisplay'
import { customBackgroundTaskKind } from '../../utils/visibleUserMessage'
import type { TaskWake, TaskWakeKind } from './turnActivityModel'

type BuiltInTaskWakeKind = 'terminal' | 'subagent' | 'workflow' | 'thread' | 'pullRequest'

export const TASK_WAKE_ICONS: Record<BuiltInTaskWakeKind, DesktopPluginIconComponent> = {
  terminal: TerminalGlyph,
  subagent: Bot,
  workflow: Workflow,
  thread: MessageSquareText,
  pullRequest: GitPullRequest
}

export const TASK_WAKE_COPY: Record<BuiltInTaskWakeKind, { param: string; show: string; started: string; generic: string; statuses: Record<string, string> }> = {
  terminal: {
    param: 'command',
    show: 'conversation.showBackgroundCommand',
    started: 'conversation.startedByBackgroundCommand',
    generic: 'conversation.startedByBackgroundCommandGeneric',
    statuses: {
      completed: 'conversation.backgroundCommandFinished',
      failed: 'conversation.backgroundCommandFailed',
      killed: 'conversation.backgroundCommandStopped',
      waitingForInput: 'conversation.backgroundCommandWaitingForInput'
    }
  },
  subagent: {
    param: 'name',
    show: 'conversation.showSubagent',
    started: 'conversation.startedBySubagent',
    generic: 'conversation.startedBySubagentGeneric',
    statuses: {
      completed: 'conversation.subagentFinished',
      failed: 'conversation.subagentFailed',
      cancelled: 'conversation.subagentStopped'
    }
  },
  workflow: {
    param: 'name',
    show: 'conversation.showWorkflow',
    started: 'conversation.startedByWorkflow',
    generic: 'conversation.startedByWorkflowGeneric',
    statuses: {
      succeeded: 'conversation.workflowFinished',
      failed: 'conversation.workflowFailed',
      cancelled: 'conversation.workflowFailed',
      interrupted: 'conversation.workflowFailed',
      stopped: 'conversation.workflowStopped'
    }
  },
  thread: {
    param: 'name',
    show: 'conversation.showChat',
    started: 'conversation.startedByChat',
    generic: 'conversation.startedByChatGeneric',
    statuses: {
      completed: 'conversation.chatFinished',
      failed: 'conversation.chatFailed',
      stopped: 'conversation.chatStopped',
      waitingForInput: 'conversation.chatWaitingForInput'
    }
  },
  pullRequest: {
    param: 'name',
    show: 'conversation.showPullRequest',
    started: 'conversation.startedByPullRequest',
    generic: 'conversation.startedByPullRequestGeneric',
    statuses: {}
  }
}

const CUSTOM_TASK_WAKE_COPY = {
  param: 'name',
  show: 'conversation.showBackgroundTask',
  started: 'conversation.startedByBackgroundTask',
  generic: 'conversation.startedByBackgroundTaskGeneric',
  statuses: {
    completed: 'conversation.backgroundTaskFinished',
    succeeded: 'conversation.backgroundTaskFinished',
    failed: 'conversation.backgroundTaskFailed',
    lost: 'conversation.backgroundTaskFailed',
    timedOut: 'conversation.backgroundTaskFailed',
    stopped: 'conversation.backgroundTaskStopped',
    cancelled: 'conversation.backgroundTaskStopped',
    killed: 'conversation.backgroundTaskStopped',
    waitingForInput: 'conversation.backgroundTaskWaitingForInput'
  } as Record<string, string>
}

function isBuiltInTaskWakeKind(kind: TaskWakeKind): kind is BuiltInTaskWakeKind {
  return kind in TASK_WAKE_COPY
}

export function taskWakeIcon(
  kind: TaskWakeKind,
  presenter?: DesktopPluginBackgroundTaskPresenter
): DesktopPluginIconComponent {
  if (isBuiltInTaskWakeKind(kind)) return TASK_WAKE_ICONS[kind]
  return presenter?.icon ?? Cog
}

export function taskWakeShowLabel(locale: AppLocale, kind: TaskWakeKind): string {
  const key = isBuiltInTaskWakeKind(kind) ? TASK_WAKE_COPY[kind].show : CUSTOM_TASK_WAKE_COPY.show
  return translate(locale, key)
}

export function taskWakeLabel(
  locale: AppLocale,
  wake: TaskWake,
  options?: { threadId?: string; presenter?: DesktopPluginBackgroundTaskPresenter }
): string {
  if (isBuiltInTaskWakeKind(wake.kind)) {
    const copy = TASK_WAKE_COPY[wake.kind]
    if (!wake.label) return translate(locale, copy.generic)
    return translate(locale, (wake.status && copy.statuses[wake.status]) || copy.started, { [copy.param]: wake.label })
  }
  const customKind = customBackgroundTaskKind(wake.kind)!
  if (options?.presenter?.formatWakeLabel) {
    try {
      const formatted = options.presenter.formatWakeLabel({
        threadId: options.threadId ?? '',
        kind: customKind,
        taskId: wake.taskId,
        label: wake.label,
        status: wake.status,
        displayText: wake.displayText,
        locale
      })
      if (formatted && formatted.trim()) return formatted.trim()
    } catch (error) {
      console.error(`Background task presenter for "${customKind}" failed to format wake label:`, error)
    }
  }
  if (wake.displayText) return wake.displayText
  if (!wake.label) return translate(locale, CUSTOM_TASK_WAKE_COPY.generic)
  return translate(
    locale,
    (wake.status && CUSTOM_TASK_WAKE_COPY.statuses[wake.status]) || CUSTOM_TASK_WAKE_COPY.started,
    { [CUSTOM_TASK_WAKE_COPY.param]: wake.label }
  )
}

/** A finished ending is not claimed while the child is still working. */
export function settledSubAgentWake(
  wake: TaskWake,
  child: Parameters<typeof subAgentEndingOutcome>[1],
  activity: ChildWorkingSources
): TaskWake {
  return subAgentEndingOutcome(wake.status, child, activity) === null ? { ...wake, status: undefined } : wake
}

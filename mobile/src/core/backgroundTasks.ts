import type { BackgroundTaskSummary, BackgroundTerminalSnapshot, SubAgentChild, WorkflowRunSummary } from '@dotcraft/sdk/contracts'

export type TaskSource = 'shell' | 'agent' | 'workflow' | 'custom'

export type TaskStatus = 'running' | 'completed' | 'failed' | 'stopped'

interface TaskBase {
  id: string
  ownerThreadId: string
  title: string
  status: TaskStatus
  startedAt: string | null
  endedAt: string | null
  stop: string | null
}

export interface AgentTurns {
  status: string | null
  tokens: number
  workedMs: number
  endedAt: string | null
}

export type BackgroundTask =
  | (TaskBase & { kind: 'shell'; output: string | null })
  | (TaskBase & { kind: 'agent'; agentPath: string | null; open: boolean; role: string | null; model: string | null; activeTurnId: string | null; activeSince: string | null; workedMs: number | null; tokens: number | null; reconciling?: boolean })
  | (TaskBase & { kind: 'workflow'; agents: number })
  | (TaskBase & { kind: 'custom'; displayName: string })

export type AgentTask = Extract<BackgroundTask, { kind: 'agent' }>

export type TaskSources = Partial<Record<TaskSource, BackgroundTask[]>>

const OUTPUT_LINES = 12

const TERMINAL_STATUS: Record<string, TaskStatus> = {
  running: 'running',
  completed: 'completed',
  killed: 'stopped',
}

const AGENT_TURN_STATUS: Record<string, TaskStatus> = {
  failed: 'failed',
  cancelled: 'stopped',
}

const WORKFLOW_STATUS: Record<string, TaskStatus> = {
  running: 'running',
  paused: 'running',
  succeeded: 'completed',
  stopped: 'stopped',
}

const CUSTOM_STATUS: Record<string, TaskStatus> = {
  running: 'running',
  stopping: 'running',
  completed: 'completed',
  stopped: 'stopped',
}

function tail(output: string | undefined): string | null {
  const lines = (output ?? '').trimEnd().split(/\r?\n/)
  const text = lines.slice(-OUTPUT_LINES).join('\n')
  return text.trim() ? text : null
}

export function terminalTask(terminal: BackgroundTerminalSnapshot): BackgroundTask | null {
  if (!terminal.sessionId || !terminal.threadId) return null
  const status = TERMINAL_STATUS[terminal.status ?? ''] ?? 'failed'
  return {
    kind: 'shell',
    id: terminal.sessionId,
    ownerThreadId: terminal.threadId,
    title: (terminal.command ?? '').split(/\r?\n/, 1)[0],
    status,
    startedAt: terminal.startedAt ?? null,
    endedAt: terminal.completedAt ?? null,
    stop: status === 'running' ? terminal.sessionId : null,
    output: tail(terminal.output),
  }
}

export function agentTask({ edge, thread }: SubAgentChild, turns: AgentTurns | null = null): AgentTask | null {
  const id = edge?.childThreadId
  if (!id || !edge?.parentThreadId) return null
  const runtime = thread?.runtime
  const running = runtime?.running === true
  return {
    kind: 'agent',
    id,
    agentPath: edge.agentPath ?? null,
    ownerThreadId: edge.parentThreadId,
    open: edge.status !== 'closed',
    title: edge.agentNickname || thread?.displayName || edge.taskName || id,
    status: running ? 'running' : edge.status === 'closed' ? 'stopped' : (AGENT_TURN_STATUS[turns?.status ?? ''] ?? 'completed'),
    startedAt: edge.createdAt ?? thread?.createdAt ?? null,
    endedAt: running ? null : (turns?.endedAt ?? thread?.lastActiveAt ?? null),
    stop: running ? id : null,
    role: [edge.agentRole, edge.profileName].filter(Boolean).join(' · ') || null,
    model: thread?.configuration?.model || null,
    activeTurnId: running ? (runtime?.activeTurnId ?? null) : null,
    activeSince: running ? (runtime?.activeTurnStartedAt ?? null) : null,
    workedMs: turns?.workedMs ?? null,
    tokens: turns?.tokens ?? null,
  }
}

export function idleAgent(task: AgentTask): AgentTask {
  const now = Date.now()
  return {
    ...task,
    activeTurnId: null,
    activeSince: null,
    stop: null,
    workedMs: taskElapsed(task, now),
    endedAt: task.activeSince ? new Date(now).toISOString() : task.endedAt,
  }
}

export function taskElapsed(task: BackgroundTask, now: number): number | null {
  if (task.kind === 'agent') {
    return task.activeSince ? (task.workedMs ?? 0) + Math.max(0, now - Date.parse(task.activeSince)) : task.workedMs
  }
  const start = Date.parse(task.startedAt ?? '')
  const end = task.status === 'running' ? now : Date.parse(task.endedAt ?? '')
  return Number.isFinite(start) && Number.isFinite(end) ? end - start : null
}

export function workflowTask(run: WorkflowRunSummary): BackgroundTask {
  const status = WORKFLOW_STATUS[run.status] ?? 'failed'
  return {
    kind: 'workflow',
    id: run.runId,
    ownerThreadId: run.threadId,
    title: run.description || run.name,
    status,
    startedAt: run.startedAt ?? run.createdAt,
    endedAt: run.completedAt ?? null,
    stop: run.controls.canStop ? run.runId : null,
    agents: run.totals.agentCount,
  }
}

export function customTask(task: BackgroundTaskSummary): BackgroundTask {
  const status = CUSTOM_STATUS[task.status] ?? 'failed'
  return {
    kind: 'custom',
    id: task.taskId,
    ownerThreadId: task.ownerThreadId,
    title: task.label || task.displayName,
    status,
    startedAt: task.startedAt ?? null,
    endedAt: null,
    stop: task.status === 'running' ? task.taskId : null,
    displayName: task.displayName,
  }
}

export function upsertTask(tasks: BackgroundTask[] | undefined, task: BackgroundTask): BackgroundTask[] {
  const list = tasks ?? []
  return list.some((entry) => entry.id === task.id) ? list.map((entry) => (entry.id === task.id ? task : entry)) : [task, ...list]
}

export function mergeAgents(previous: BackgroundTask[] | undefined, listed: BackgroundTask[]): BackgroundTask[] {
  const ids = new Set(listed.map((task) => task.id))
  const gone = (previous ?? [])
    .filter((task) => !ids.has(task.id))
    .map((task): BackgroundTask => ({
      ...(task.kind === 'agent' ? { ...idleAgent(task), open: false } : task),
      ...(task.status === 'running' ? { status: 'stopped', stop: null } : {}),
    }))
  return [...listed, ...gone]
}

function time(value: string | null): number {
  return Date.parse(value ?? '') || 0
}

export function chatTasks(sources: TaskSources | undefined): { running: BackgroundTask[]; completed: BackgroundTask[] } {
  const all = [...(sources?.shell ?? []), ...(sources?.agent ?? []), ...(sources?.workflow ?? []), ...(sources?.custom ?? [])]
  return {
    running: all.filter((task) => task.status === 'running').sort((left, right) => time(right.startedAt) - time(left.startedAt)),
    completed: all
      .filter((task) => task.status !== 'running')
      .sort((left, right) => time(right.endedAt ?? right.startedAt) - time(left.endedAt ?? left.startedAt)),
  }
}

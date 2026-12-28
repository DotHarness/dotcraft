export interface FakeTerminal {
  sessionId: string
  isBackground: boolean
  threadId: string
  command: string
  status: 'running' | 'completed' | 'failed' | 'killed'
  startedAt: string
  completedAt?: string
  exitCode?: number
  output: string
  turnId?: string
  backgroundReason?: string | null
}

export interface FakeAgent {
  childThreadId: string
  parentThreadId: string
  nickname: string
  role: string
  running: boolean
  closed?: boolean
  lastTurn?: 'completed' | 'failed' | 'cancelled'
  tokens?: number
  earlierTurns?: { startedAt: string; completedAt: string }[]
  activeSince?: string
  createdAt: string
  updatedAt: string
}

export interface FakeWorkflowRun {
  runId: string
  threadId: string
  name: string
  description: string
  status: 'running' | 'paused' | 'stopped' | 'succeeded' | 'failed' | 'interrupted'
  createdAt: string
  completedAt?: string
  agentCount: number
}

export interface FakeCustomTask {
  taskId: string
  kind: string
  displayName: string
  ownerThreadId: string
  label: string
  status: 'running' | 'stopping' | 'completed' | 'failed' | 'stopped'
  startedAt?: string
}

export interface FakeBackgroundSeed {
  terminals?: FakeTerminal[]
  agents?: FakeAgent[]
  workflows?: FakeWorkflowRun[]
  customTasks?: FakeCustomTask[]
}

type Outcome = { result?: unknown; error?: { code: number; message: string }; after?: () => void }

export interface FakeBackgroundHost {
  notify(threadId: string, method: string, params: Record<string, unknown>): void
  workflowFinished(run: FakeWorkflowRun): void
}

function stamp(): string {
  return new Date().toISOString()
}

function terminalBody(terminal: FakeTerminal): Record<string, unknown> {
  return {
    ...terminal,
    turnId: terminal.turnId ?? null,
    callId: null,
    workingDirectory: '',
    source: 'host',
    exitCode: terminal.exitCode ?? null,
    completedAt: terminal.completedAt ?? null,
    backgroundReason: terminal.backgroundReason ?? null,
  }
}

function taskName(agent: FakeAgent): string {
  return agent.nickname.toLowerCase().replace(/[^a-z0-9]+/g, '_')
}

function agentBody(agent: FakeAgent): Record<string, unknown> {
  return {
    edge: {
      parentThreadId: agent.parentThreadId,
      childThreadId: agent.childThreadId,
      depth: 1,
      agentPath: `/root/${taskName(agent)}`,
      taskName: taskName(agent),
      agentNickname: agent.nickname,
      agentRole: agent.role,
      profileName: 'native',
      runtimeType: 'native',
      supportsClose: true,
      supportsSendMessage: true,
      supportsFollowupTask: true,
      status: agent.closed ? 'closed' : 'open',
      createdAt: agent.createdAt,
      updatedAt: agent.closed ? agent.updatedAt : agent.createdAt,
    },
    thread: {
      id: agent.childThreadId,
      displayName: agent.nickname,
      createdAt: agent.createdAt,
      lastActiveAt: agent.updatedAt,
      source: { kind: 'subagent' },
      configuration: { model: 'atlas-2' },
      runtime: {
        running: agent.running,
        busy: agent.running,
        activeTurnId: agent.running ? `turn_${agent.childThreadId}` : null,
        activeTurnStartedAt: agent.running ? (agent.activeSince ?? agent.createdAt) : null,
        waitingOnApproval: false,
        waitingOnInput: false,
      },
    },
  }
}

function runBody(run: FakeWorkflowRun): Record<string, unknown> {
  const active = run.status === 'running' || run.status === 'paused'
  return {
    ...run,
    startedAt: run.createdAt,
    totals: {
      agentCount: run.agentCount,
      queuedCount: 0,
      runningCount: active ? 1 : 0,
      completedCount: active ? run.agentCount - 1 : run.agentCount,
      failedCount: 0,
      stoppedCount: 0,
      replayedCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      toolCallCount: 0,
    },
    controls: { canPause: run.status === 'running', canStop: active, canResume: !active },
    phases: [],
    unphasedAgents: [],
  }
}

export class FakeBackground {
  readonly terminals: FakeTerminal[]
  readonly agents: FakeAgent[]
  readonly workflows: FakeWorkflowRun[]
  readonly customTasks: FakeCustomTask[]

  constructor(
    seed: FakeBackgroundSeed,
    private readonly host: FakeBackgroundHost,
  ) {
    this.terminals = seed.terminals ?? []
    this.agents = seed.agents ?? []
    this.workflows = seed.workflows ?? []
    this.customTasks = seed.customTasks ?? []
  }

  handle(method: string, params: Record<string, unknown>): Outcome | null {
    switch (method) {
      case 'terminal/list': {
        const terminals = this.terminals
          .filter((entry) => entry.threadId === params.threadId && (!params.activityOnly || (entry.isBackground && entry.status === 'running')))
          .map((entry) => terminalBody(params.activityOnly ? { ...entry, output: '' } : entry))
        return { result: { terminals } }
      }
      case 'terminal/stop': {
        const terminal = this.terminals.find((entry) => entry.sessionId === params.sessionId)
        if (!terminal) return { error: { code: -32602, message: 'Unknown terminal session.' } }
        if (terminal.status === 'running') Object.assign(terminal, { status: 'killed', completedAt: stamp() })
        return { result: { terminal: terminalBody(terminal) }, after: () => this.host.notify(terminal.threadId, 'terminal/completed', { terminal: terminalBody(terminal) }) }
      }
      case 'subagent/children/list':
        return {
          result: {
            data: this.agents.filter((entry) => entry.parentThreadId === params.parentThreadId && (params.includeClosed === true || !entry.closed)).map(agentBody),
          },
        }
      case 'turn/interrupt': {
        const agent = this.agents.find((entry) => entry.childThreadId === params.threadId)
        if (!agent) return null
        if (!agent.running) return { error: { code: -32014, message: 'Turn not running.' } }
        Object.assign(agent, { running: false, lastTurn: 'cancelled', updatedAt: stamp() })
        return {
          result: {},
          after: () => this.host.notify(agent.parentThreadId, 'subagent/graph/changed', { parentThreadId: agent.parentThreadId, childThreadId: agent.childThreadId }),
        }
      }
      case 'thread/turns/list': {
        const agent = this.agents.find((entry) => entry.childThreadId === params.threadId)
        if (!agent) return null
        const tokenUsage = agent.tokens ? { tokenUsage: { inputTokens: Math.round(agent.tokens * 0.97), outputTokens: agent.tokens - Math.round(agent.tokens * 0.97), totalTokens: agent.tokens } } : {}
        const turn = {
          id: `turn_${agent.childThreadId}`,
          threadId: agent.childThreadId,
          status: agent.running ? 'running' : (agent.lastTurn ?? 'completed'),
          startedAt: agent.activeSince ?? agent.createdAt,
          completedAt: agent.running ? null : agent.updatedAt,
          ...tokenUsage,
        }
        const earlier = (agent.earlierTurns ?? []).map((entry, index) => ({ id: `turn_${agent.childThreadId}_${index}`, threadId: agent.childThreadId, status: 'completed', ...entry }))
        return { result: { data: [turn, ...earlier.reverse()] } }
      }
      case 'workflow/run/list': {
        const runs = this.workflows
          .filter((entry) => entry.threadId === params.threadId)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        const start = Number(params.cursor ?? 0)
        const end = start + Math.min(Number(params.limit ?? 50), 200)
        return { result: { runs: runs.slice(start, end).map(runBody), ...(end < runs.length ? { nextCursor: String(end) } : {}) } }
      }
      case 'workflow/run/stop': {
        const run = this.workflows.find((entry) => entry.runId === params.runId && entry.threadId === params.threadId)
        if (!run) return { error: { code: -32602, message: 'workflow_run_not_found' } }
        if (run.status === 'running' || run.status === 'paused') Object.assign(run, { status: 'stopped', completedAt: stamp() })
        return { result: { run: runBody(run) }, after: () => this.updated(run, 'control') }
      }
      case 'backgroundTask/list': {
        const runningOnly = params.runningOnly !== false
        const tasks = this.customTasks.filter((entry) =>
          entry.ownerThreadId === params.threadId && (!runningOnly || entry.status === 'running' || entry.status === 'stopping'))
        return { result: { tasks: tasks.map((entry) => ({ ...entry })) } }
      }
      case 'backgroundTask/stop': {
        const task = this.customTasks.find((entry) => entry.taskId === params.taskId && entry.ownerThreadId === params.threadId)
        if (!task) return { error: { code: -32600, message: 'Unknown custom background task.' } }
        if (task.status === 'running' || task.status === 'stopping') task.status = 'stopped'
        return {
          result: { task: { ...task } },
          after: () => this.host.notify(task.ownerThreadId, 'backgroundTask/changed', { threadId: task.ownerThreadId }),
        }
      }
      default:
        return null
    }
  }

  private updated(run: FakeWorkflowRun, reason: string): void {
    this.host.notify(run.threadId, 'workflow/run/updated', { threadId: run.threadId, runId: run.runId, reason })
  }

  finishWorkflow(runId: string): void {
    const run = this.workflows.find((entry) => entry.runId === runId)
    if (!run || run.status !== 'running') return
    Object.assign(run, { status: 'succeeded', completedAt: stamp() })
    this.updated(run, 'terminal')
    this.host.workflowFinished(run)
  }

  reportUsage(childThreadId: string, totalTokens: number): void {
    const agent = this.agents.find((entry) => entry.childThreadId === childThreadId)
    if (!agent) return
    const usage = { totalTokens, inputTokens: totalTokens, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 }
    this.host.notify(agent.parentThreadId, 'thread/tokenUsage/updated', {
      threadId: childThreadId,
      turnId: `turn_${childThreadId}`,
      tokenUsage: { total: usage, last: usage },
    })
  }

  finishAgent(childThreadId: string): void {
    const agent = this.agents.find((entry) => entry.childThreadId === childThreadId)
    if (!agent) return
    Object.assign(agent, { running: false, lastTurn: 'completed', updatedAt: stamp() })
    this.host.notify(childThreadId, 'thread/status/changed', {
      threadId: childThreadId,
      runtime: { running: false, busy: false, activeTurnId: null, waitingOnApproval: false, waitingOnInput: false },
    })
    this.touchAgent(childThreadId)
  }

  touchAgent(childThreadId: string): void {
    const agent = this.agents.find((entry) => entry.childThreadId === childThreadId)
    if (agent) this.host.notify(agent.parentThreadId, 'subagent/graph/changed', { parentThreadId: agent.parentThreadId, childThreadId })
  }

  handoffTerminal(sessionId: string): void {
    const terminal = this.terminals.find((entry) => entry.sessionId === sessionId)
    if (!terminal || terminal.status !== 'running') return
    terminal.isBackground = true
    this.host.notify(terminal.threadId, 'terminal/backgrounded', { terminal: terminalBody(terminal) })
  }

  finishTerminal(sessionId: string): void {
    const terminal = this.terminals.find((entry) => entry.sessionId === sessionId)
    if (!terminal || terminal.status !== 'running') return
    Object.assign(terminal, { status: 'completed', exitCode: 0, completedAt: stamp() })
    this.host.notify(terminal.threadId, 'terminal/completed', { terminal: terminalBody(terminal) })
  }

  startCustomTask(task: FakeCustomTask): void {
    this.customTasks.push(task)
    this.host.notify(task.ownerThreadId, 'backgroundTask/changed', { threadId: task.ownerThreadId })
  }

  finishCustomTask(taskId: string, status: 'completed' | 'failed' = 'completed'): void {
    const task = this.customTasks.find((entry) => entry.taskId === taskId)
    if (!task || task.status !== 'running') return
    task.status = status
    this.host.notify(task.ownerThreadId, 'backgroundTask/changed', { threadId: task.ownerThreadId })
  }
}

import { afterEach, describe, expect, it } from 'vitest'
import { createStudio } from '../demo/seed'
import { createHarness, waitFor, type Harness } from '../test/harness'
import { chatTasks, taskElapsed, type BackgroundTask } from './backgroundTasks'

const harnesses: Harness[] = []

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.session.dispose()
})

async function openReview(newerRuns = 0, prepare: (computer: ReturnType<typeof createStudio>) => void = () => undefined) {
  const computer = createStudio(new Date())
  computer.streamDelayMs = 1
  prepare(computer)
  const review = computer.background.workflows.find((run) => run.runId === 'run_review')!
  for (let index = 0; index < newerRuns; index += 1) {
    computer.background.workflows.push({
      ...review,
      runId: `run_old_${index}`,
      status: 'succeeded',
      createdAt: new Date(Date.parse(review.createdAt) + 1_000 + index).toISOString(),
      completedAt: review.createdAt,
    })
  }
  const harness = createHarness([computer])
  harnesses.push(harness)
  const state = () => harness.computerState()
  await harness.session.boot()
  await waitFor(() => state().link === 'online' && !state().syncing)
  const key = Object.values(state().chats).find((chat) => chat.title === 'Review the release branch')!.key
  harness.link().openChat(key)
  await waitFor(() => Object.keys(state().tasks[key] ?? {}).length === 4)
  const tasks = () => chatTasks(state().tasks[key])
  return { computer, harness, key, tasks }
}

describe('background tasks', () => {
  it('discovers only active background terminals alongside agents and workflow runs', async () => {
    const { tasks, computer } = await openReview()
    expect(computer.calls.find((call) => call.method === 'terminal/list')?.params).toEqual({
      threadId: 'thread_release_review', activityOnly: true,
    })
    expect(tasks().running.find((task) => task.kind === 'shell')).toMatchObject({ output: null })
    expect(tasks().running.map((task) => [task.kind, task.id])).toEqual([
      ['workflow', 'run_review'],
      ['shell', 'term_docs_dev'],
    ])
    expect(tasks().completed.map((task) => [task.kind, task.id, task.status])).toEqual([
      ['workflow', 'run_changelog', 'completed'],
      ['agent', 'thread_link_checker', 'completed'],
    ])
  })

  it('lists handed-off commands and excludes foreground completion', async () => {
    const { tasks } = await openReview(0, (computer) => {
      const threadId = 'thread_release_review'
      const startedAt = new Date().toISOString()
      computer.background.terminals.push(
        { sessionId: 'term_yielded', isBackground: true, threadId, command: 'npm run build', status: 'running', startedAt, output: '', turnId: 'turn_earlier', backgroundReason: null },
        { sessionId: 'term_quick', isBackground: false, threadId, command: 'git status', status: 'completed', startedAt, completedAt: startedAt, output: '', turnId: 'turn_earlier', backgroundReason: null },
      )
    })
    expect(tasks().running.map((task) => task.id)).toContain('term_yielded')
    expect([...tasks().running, ...tasks().completed].map((task) => task.id)).not.toContain('term_quick')
  })

  it('shows a command handed over after its yield time and how each subagent stands', async () => {
    const computer = createStudio(new Date())
    computer.streamDelayMs = 1
    const harness = createHarness([computer])
    harnesses.push(harness)
    const state = () => harness.computerState()
    await harness.session.boot()
    await waitFor(() => state().link === 'online' && !state().syncing)
    const key = Object.values(state().chats).find((chat) => chat.title === 'Check the API against its docs')!.key
    harness.link().openChat(key)
    await waitFor(() => Object.keys(state().tasks[key] ?? {}).length === 4)
    const { running, completed } = chatTasks(state().tasks[key])
    expect(running.map((task) => task.id)).toEqual(expect.arrayContaining(['term_api_dev', 'thread_schema_auditor']))
    expect(completed.map((task) => [task.id, task.status])).toEqual(
      expect.arrayContaining([
        ['thread_docs_reviewer', 'failed'],
        ['thread_changelog_checker', 'stopped'],
      ]),
    )

    const auditor = running.find((task) => task.id === 'thread_schema_auditor')!
    expect(auditor.kind === 'agent' && [auditor.model, auditor.tokens]).toEqual(['atlas-2', 275_300])

    const tokensOf = () => chatTasks(state().tasks[key]).running.find((task) => task.id === 'thread_schema_auditor')
    computer.background.reportUsage('thread_schema_auditor', 301_000)
    await waitFor(() => { const task = tokensOf(); return task?.kind === 'agent' && task.tokens === 301_000 })
    const refreshes = computer.calls.filter((call) => call.method === 'subagent/children/list').length
    computer.background.touchAgent('thread_schema_auditor')
    await waitFor(() => computer.calls.filter((call) => call.method === 'subagent/children/list').length > refreshes)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(tokensOf()).toMatchObject({ tokens: 301_000 })
    await harness.link().stopTask(key, auditor)
    await waitFor(() => chatTasks(state().tasks[key]).completed.some((task) => task.id === 'thread_schema_auditor'))
    expect(chatTasks(state().tasks[key]).completed.find((task) => task.id === 'thread_schema_auditor')?.status).toBe('stopped')
    expect(computer.calls.filter((call) => call.method === 'turn/interrupt').map((call) => call.params)).toEqual([
      { threadId: 'thread_schema_auditor', turnId: 'turn_thread_schema_auditor' },
    ])
    expect(computer.calls.some((call) => call.method === 'subagent/close')).toBe(false)
  })

  it('adds up the time a subagent worked and lists the latest to finish first', async () => {
    const computer = createStudio(new Date())
    computer.streamDelayMs = 1
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
    const parentThreadId = 'thread_api_checks'
    const { project, thread } = computer.thread(parentThreadId)
    project.threads.push({ ...thread, id: 'thread_returning', source: 'subagent', items: [], turns: [], pending: [] })
    computer.background.agents.push({
      childThreadId: 'thread_returning', parentThreadId, nickname: 'Returning', role: 'worker', running: true, updatedAt: ago(1),
      createdAt: ago(30), earlierTurns: [{ startedAt: ago(30), completedAt: ago(28) }], activeSince: ago(1),
    })
    const harness = createHarness([computer])
    harnesses.push(harness)
    const state = () => harness.computerState()
    await harness.session.boot()
    await waitFor(() => state().link === 'online' && !state().syncing)
    const key = Object.values(state().chats).find((chat) => chat.threadId === parentThreadId)!.key
    harness.link().openChat(key)
    const listed = (status: 'running' | 'completed') => chatTasks(state().tasks[key])[status]
    const minutes = (task: BackgroundTask) => Math.round(taskElapsed(task, Date.now())! / 60_000)
    await waitFor(() => listed('running').some((task) => task.id === 'thread_returning'))
    expect(minutes(listed('running').find((task) => task.id === 'thread_returning')!)).toBe(3)

    computer.background.finishAgent('thread_returning')
    await waitFor(() => { const task = listed('completed')[0]; return task?.kind === 'agent' && task.id === 'thread_returning' && task.reconciling === false })
    expect(minutes(listed('completed')[0])).toBe(3)
  })

  it('keeps a running workflow that falls past the first page of runs', async () => {
    const { tasks } = await openReview(250)
    expect(tasks().running.map((task) => task.id)).toContain('run_review')
    expect(tasks().completed.filter((task) => task.kind === 'workflow')).toHaveLength(251)
  })

  it('follows terminal and workflow notifications and stops a task through its own method', async () => {
    const { computer, harness, key, tasks } = await openReview()
    computer.background.terminals.find((entry) => entry.sessionId === 'term_docs_dev')!.output = 'done'
    computer.background.finishTerminal('term_docs_dev')
    await waitFor(() => tasks().running.length === 1)

    await harness.link().stopTask(key, tasks().running[0])
    await waitFor(() => tasks().running.length === 0)
    expect(tasks().completed.find((task) => task.id === 'run_review')?.status).toBe('stopped')
    expect(computer.calls.filter((call) => call.method === 'workflow/run/stop').map((call) => call.params)).toEqual([
      { threadId: harness.computerState().chats[key].threadId, runId: 'run_review' },
    ])

    const previous = harness.computerState().tasks[key].shell
    harness.link().closeChat(key)
    harness.link().openChat(key)
    await waitFor(() => harness.computerState().tasks[key].shell !== previous)
    expect(tasks().completed.find((task) => task.id === 'term_docs_dev')).toMatchObject({ status: 'completed', output: 'done' })
  })

  it('syncs custom background tasks on backgroundTask/changed and stops them via backgroundTask/stop', async () => {
    const { computer, harness, key, tasks } = await openReview()
    const threadId = harness.computerState().chats[key].threadId
    computer.background.startCustomTask({
      taskId: 'job_1',
      kind: 'job',
      displayName: 'Job',
      ownerThreadId: threadId,
      label: 'Build bundle',
      status: 'running',
      startedAt: new Date().toISOString(),
    })

    await waitFor(() => tasks().running.some((task) => task.id === 'job_1'))
    const runningCustom = tasks().running.find((task) => task.id === 'job_1')!
    expect(runningCustom).toMatchObject({ kind: 'custom', displayName: 'Job', title: 'Build bundle', stop: 'job_1' })

    computer.background.startCustomTask({
      taskId: 'job_2',
      kind: 'job',
      displayName: 'Job',
      ownerThreadId: threadId,
      label: 'Run check',
      status: 'running',
      startedAt: new Date().toISOString(),
    })
    await waitFor(() => tasks().running.some((task) => task.id === 'job_2'))

    await harness.link().stopTask(key, runningCustom)
    await waitFor(() => tasks().completed.some((task) => task.id === 'job_1' && task.status === 'stopped'))
    expect(computer.calls.filter((call) => call.method === 'backgroundTask/stop').map((call) => call.params)).toEqual([
      { threadId, taskId: 'job_1' },
    ])

    computer.background.finishCustomTask('job_2')
    await waitFor(() => tasks().completed.some((task) => task.id === 'job_2' && task.status === 'completed'))
  })
})

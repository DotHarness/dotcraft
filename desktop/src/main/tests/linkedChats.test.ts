import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as settle } from 'node:timers/promises'
import { JsonRpcError, RequestTimeoutError } from '@dotcraft/sdk/wire'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DesktopLinkedChats,
  type LinkedChatChild,
  type LinkedChatConnection,
  type LinkedChatRef
} from '../threadTasks/linkedChats'

vi.mock('node:timers/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:timers/promises')>(),
  setTimeout: (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
}))

const PARENT: LinkedChatRef = { threadId: 'parent', projectId: 'chats', workspacePath: '/chats' }
const CHILD: LinkedChatChild = {
  threadId: 'child', projectId: 'repo', workspacePath: '/repo', projectName: 'Repository', title: 'Work'
}

function statePath() {
  const directory = mkdtempSync(join(tmpdir(), 'linked-chats-'))
  directories.push(directory)
  return join(directory, 'links.json')
}
const directories: string[] = []
afterEach(() => directories.splice(0).forEach(directory => rmSync(directory, { force: true, recursive: true })))

function agentMessage(text: string, phase = 'final_answer', deliveryMode?: string) {
  return { type: 'agentMessage', payload: { text, phase, deliveryMode } }
}

function wrapUp(args: object, shown = true) {
  return {
    type: 'dynamicToolCall',
    payload: { toolName: 'WrapUp', namespace: 'desktop_conversation', arguments: args, success: true, structuredContent: { shown } }
  }
}

function userMessage(payload: { deliveryMode?: string; triggerKind?: string } = {}) {
  return { type: 'userMessage', payload: { text: 'message', ...payload } }
}

function turn(id: string, status: string, items?: Array<{ type: string; payload: object }>, startedAt?: string) {
  return { id, status, items, startedAt }
}

function appServer({ projectId, workspacePath }: LinkedChatRef) {
  const state = {
    header: { status: 'active', runtime: {} as object, displayName: undefined as string | undefined, plan: undefined as object | undefined },
    turns: [] as ReturnType<typeof turn>[],
    items: [] as Array<{ turnId: string; item: object }>,
    terminals: [] as Array<{ threadId: string; sessionId: string; status: string; isBackground: boolean }>
  }
  const notify = vi.fn(async (_params: unknown): Promise<{ queued: boolean }> => ({ queued: true }))
  const readHeader = vi.fn(async (_params?: unknown) => ({ thread: state.header }))
  const readTurns = vi.fn(async (_params?: unknown) => ({ data: state.turns }))
  const request = vi.fn(async (method: string, params?: unknown) => {
    switch (method) {
      case 'thread/read': return await readHeader(params)
      case 'thread/turns/list': return await readTurns(params)
      case 'turn/notify': return await notify(params)
      case 'thread/items/list': return { data: state.items }
      case 'terminal/list': return { terminals: state.terminals }
      default: throw new Error(`Unexpected request: ${method}`)
    }
  })
  const connection: LinkedChatConnection = { projectId, workspacePath, request: request as LinkedChatConnection['request'] }
  return { connection, notify, readHeader, readTurns, state }
}

function runtime(chats: DesktopLinkedChats, child: ReturnType<typeof appServer>, value: object) {
  child.state.header.runtime = value
  chats.handleNotification(child.connection, 'thread/status/changed', { threadId: CHILD.threadId, runtime: value })
}

const IMMEDIATE = { waitSettleMs: 0, completionBatchMs: 0 } as const

async function fixture(filePath: string | null = null) {
  const chats = new DesktopLinkedChats(filePath, undefined, undefined, IMMEDIATE)
  const parent = appServer(PARENT)
  const child = appServer(CHILD)
  chats.link(PARENT, CHILD)
  chats.connected(parent.connection)
  chats.connected(child.connection)
  await settle()
  return { chats, parent, child }
}

describe('linked chat registry', () => {
  it('keeps a followed chat’s last known requests when its project is offline', () => {
    const filePath = statePath()
    const chats = new DesktopLinkedChats(filePath)
    chats.link(PARENT, CHILD)
    const pull = {
      provider: 'github', host: 'github.com', path: 'example/api', number: 84, kind: 'pull', state: 'open',
      title: 'Improve routing', author: 'dev', authorAvatarUrl: null, createdAt: '2026-12-19T00:00:00Z',
      checks: { state: 'none', counts: null }, additions: null, deletions: null, changedFiles: null
    } as const
    chats.setPulls(CHILD.projectId, CHILD.threadId, [pull])
    chats.setPulls('unrelated', CHILD.threadId, [])
    const restored = new DesktopLinkedChats(filePath)
    expect(restored.listForThread(PARENT.threadId)[0].pulls).toEqual([pull])
    restored.setPulls(CHILD.projectId, CHILD.threadId, [])
    expect(restored.listForThread(PARENT.threadId)[0].pulls).toBeUndefined()
  })

  it('persists links newest first, with project-scoped identity, and removes either endpoint', () => {
    const filePath = statePath()
    const otherParent = { ...PARENT, projectId: 'another-project-with-the-same-path' }
    const nextChild = { ...CHILD, threadId: 'second-child' }
    const first = new DesktopLinkedChats(filePath)
    first.link(PARENT, CHILD)
    first.link(otherParent, nextChild)
    first.link(PARENT, nextChild)

    const reopened = new DesktopLinkedChats(filePath, undefined, undefined, IMMEDIATE)
    expect(reopened.list(PARENT).map(({ child }) => child.threadId)).toEqual(['second-child', 'child'])
    expect(reopened.find(otherParent, CHILD.threadId)).toBeUndefined()
    expect(reopened.linkedProjectBetween(PARENT, CHILD.threadId)).toBe(CHILD.projectId)
    expect(reopened.linkedProjectBetween(CHILD, PARENT.threadId)).toBe(PARENT.projectId)
    expect(reopened.linkedProjectBetween(otherParent, CHILD.threadId)).toBeUndefined()

    const parent = appServer(PARENT)
    reopened.connected(parent.connection)
    reopened.handleNotification(parent.connection, 'thread/archived', { threadId: PARENT.threadId })
    expect(reopened.list(PARENT)).toEqual([])
    expect(reopened.list(otherParent)).toHaveLength(1)

    const child = appServer(CHILD)
    reopened.connected(child.connection)
    reopened.handleNotification(child.connection, 'thread/deleted', { threadId: nextChild.threadId })
    expect(new DesktopLinkedChats(filePath).list(otherParent)).toEqual([])
  })

  it('tracks whether a linked chat is unread from its read receipt and persists it', async () => {
    const filePath = statePath()
    const chats = new DesktopLinkedChats(filePath, undefined, undefined, IMMEDIATE)
    const child = appServer(CHILD)
    Object.assign(child.state.header, { readState: { revision: '1', firstUnread: { turnId: 'done' } } })
    chats.link(PARENT, CHILD)
    chats.connected(child.connection)
    await settle()
    expect(chats.find(PARENT, CHILD.threadId)?.unread).toBe(true)
    expect(new DesktopLinkedChats(filePath).find(PARENT, CHILD.threadId)?.unread).toBe(true)

    chats.handleNotification(child.connection, 'thread/readState/changed', {
      threadId: CHILD.threadId,
      readState: { revision: '2', firstUnread: null }
    })
    expect(chats.find(PARENT, CHILD.threadId)?.unread).toBeUndefined()
    expect(new DesktopLinkedChats(filePath).find(PARENT, CHILD.threadId)?.unread).toBeUndefined()
  })

  it('records the chat branch from its header and rereads it when the chat status changes', async () => {
    const { chats, child } = await fixture()
    expect(chats.find(PARENT, CHILD.threadId)?.git).toBeUndefined()

    Object.assign(child.state.header, {
      gitInfo: { originUrl: 'https://github.com/lab/repo.git', branch: 'fix/build' },
      worktree: { branchName: 'fix/build', path: '/repo-worktree' }
    })
    runtime(chats, child, { running: false })
    await settle()
    await settle()
    expect(chats.find(PARENT, CHILD.threadId)?.git).toEqual({
      originUrl: 'https://github.com/lab/repo.git',
      branch: 'fix/build',
      worktreeBranch: 'fix/build',
      worktreePath: '/repo-worktree'
    })
  })

  it('does not deliver reports to a parent archived while Desktop was disconnected', async () => {
    const { chats, parent, child } = await fixture()
    chats.disconnected(parent.connection)
    child.state.turns = [turn('completed', 'completed')]
    runtime(chats, child, { running: false })
    await settle()
    parent.state.header.status = 'archived'

    chats.connected(parent.connection)
    await settle()
    expect(chats.list(PARENT)).toEqual([])
    expect(parent.notify).not.toHaveBeenCalled()
  })
})

describe('following an existing chat', () => {
  it('reports new work after reconnect, without replaying old work or reporting after unfollow', async () => {
    const filePath = statePath()
    const child = appServer(CHILD)
    const parent = appServer(PARENT)
    const finished = turn('previous', 'completed', [agentMessage('Old result')], '2026-11-25T00:00:00Z')
    child.state.turns = [finished]
    new DesktopLinkedChats(filePath).follow(PARENT, CHILD, finished)

    const reopened = new DesktopLinkedChats(filePath, undefined, undefined, IMMEDIATE)
    reopened.connected(parent.connection)
    reopened.connected(child.connection)
    await settle()
    expect(parent.notify).not.toHaveBeenCalled()

    reopened.disconnected(child.connection)
    child.state.turns = [turn('next', 'completed', [agentMessage('New result')], '2026-11-25T00:01:00Z')]
    reopened.connected(child.connection)
    await settle()
    expect(parent.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'completed', result: 'New result' }))

    reopened.unlink(reopened.list(PARENT)[0])
    runtime(reopened, child, { activeTurnId: 'later', waitingOnInput: true })
    await settle()
    expect(parent.notify).toHaveBeenCalledTimes(1)
    expect(new DesktopLinkedChats(filePath).list(PARENT)).toEqual([])
  })

  it('detaches a chat started here so its parent is no longer reported to', async () => {
    const filePath = statePath()
    const { chats, parent, child } = await fixture(filePath)
    runtime(chats, child, { activeTurnId: 'running', running: true })
    expect(chats.startedLinks()).toHaveLength(1)
    expect(chats.holdsConnection(child.connection)).toBe(true)

    expect(chats.detach({ threadId: CHILD.threadId, projectId: CHILD.projectId })).toBe(true)
    child.state.turns = [turn('running', 'completed', [agentMessage('Done')])]
    runtime(chats, child, { running: false })
    await settle()

    expect(parent.notify).not.toHaveBeenCalled()
    expect(chats.startedLinks()).toEqual([])
    expect(chats.holdsConnection(child.connection)).toBe(false)
    expect(new DesktopLinkedChats(filePath).list(PARENT)).toEqual([])
    expect(chats.detach({ threadId: CHILD.threadId, projectId: CHILD.projectId })).toBe(false)
  })

  it('remembers a removed link until the chat is followed again or archived', async () => {
    const filePath = statePath()
    const { chats, child } = await fixture(filePath)
    chats.detach({ threadId: CHILD.threadId, projectId: CHILD.projectId })
    expect(new DesktopLinkedChats(filePath).wasStopped(PARENT, CHILD)).toBe(true)
    expect(chats.stoppedChildren(PARENT.threadId)).toEqual([{ threadId: CHILD.threadId, projectId: CHILD.projectId, workspacePath: CHILD.workspacePath }])

    chats.follow(PARENT, CHILD)
    expect(chats.wasStopped(PARENT, CHILD)).toBe(false)
    chats.unlink(chats.list(PARENT)[0])
    expect(chats.wasStopped(PARENT, CHILD)).toBe(true)

    chats.handleNotification(child.connection, 'thread/archived', { threadId: CHILD.threadId })
    expect(new DesktopLinkedChats(filePath).wasStopped(PARENT, CHILD)).toBe(false)
  })

  it('puts a followed chat back when it is unarchived, without reporting the Turn archiving stopped', async () => {
    const filePath = statePath()
    const chats = new DesktopLinkedChats(filePath, undefined, undefined, IMMEDIATE)
    const parent = appServer(PARENT)
    const child = appServer(CHILD)
    const reported = turn('first', 'completed', [agentMessage('First')], '2026-11-25T00:00:00Z')
    child.state.turns = [reported]
    chats.follow(PARENT, CHILD, reported)
    chats.follow(PARENT, { ...CHILD, threadId: 'newer' })
    chats.connected(parent.connection)
    chats.connected(child.connection)
    runtime(chats, child, { activeTurnId: 'stopped', running: true })
    await settle()

    chats.handleNotification(child.connection, 'thread/archived', { threadId: CHILD.threadId })
    chats.handleNotification(child.connection, 'thread/archived', { threadId: CHILD.threadId })
    expect(chats.find(PARENT, CHILD.threadId)).toBeUndefined()
    expect(new DesktopLinkedChats(filePath).find(PARENT, CHILD.threadId)).toBeUndefined()

    parent.notify.mockClear()
    child.state.header.runtime = {}
    child.state.turns = [turn('stopped', 'cancelled', undefined, '2026-11-25T00:01:00Z'), reported]
    chats.handleNotification(child.connection, 'thread/unarchived', { threadId: CHILD.threadId })
    await settle()
    expect(chats.find(PARENT, CHILD.threadId)).toMatchObject({ followed: true, status: 'stopped' })
    expect(new DesktopLinkedChats(filePath).find(PARENT, CHILD.threadId)).toMatchObject({ followed: true })
    expect(parent.notify).not.toHaveBeenCalled()

    child.state.turns = [turn('next', 'completed', [agentMessage('Next')], '2026-11-25T00:02:00Z')]
    runtime(chats, child, { activeTurnId: 'next', running: true })
    runtime(chats, child, { running: false })
    await settle()
    expect(parent.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'completed', result: 'Next' }))
  })

  it('does not follow a chat again after its deletion or its parent’s archive', async () => {
    const { chats, parent, child } = await fixture()
    chats.handleNotification(child.connection, 'thread/archived', { threadId: CHILD.threadId })
    chats.handleNotification(parent.connection, 'thread/archived', { threadId: PARENT.threadId })
    chats.handleNotification(child.connection, 'thread/unarchived', { threadId: CHILD.threadId })
    expect(chats.list(PARENT)).toEqual([])
    chats.handleNotification(parent.connection, 'thread/unarchived', { threadId: PARENT.threadId })
    expect(chats.list(PARENT)).toEqual([])

    chats.link(PARENT, CHILD)
    chats.handleNotification(child.connection, 'thread/archived', { threadId: CHILD.threadId })
    chats.handleNotification(child.connection, 'thread/deleted', { threadId: CHILD.threadId })
    chats.handleNotification(child.connection, 'thread/unarchived', { threadId: CHILD.threadId })
    expect(chats.list(PARENT)).toEqual([])
  })

  it('blocks a report cycle through started and followed chats', () => {
    const chats = new DesktopLinkedChats(null)
    const third = { ...CHILD, threadId: 'third' }
    chats.link(PARENT, CHILD)
    chats.follow(CHILD, third)
    expect(chats.follow(third, { ...PARENT, projectName: 'Chats', title: 'Parent' })).toBe('cycle')
  })
})

describe('following linked chats', () => {
  it('holds one connection across background work, then reports the durable final reply once', async () => {
    const { chats, parent, child } = await fixture()
    const secondWindow = appServer(CHILD)
    chats.connected(secondWindow.connection)
    const finalText = 'a'.repeat(2000) + 'extra'
    runtime(chats, child, { activeTurnId: 'first', running: true })
    child.state.turns = [turn('first', 'completed', [
      agentMessage('earlier'),
      agentMessage(finalText),
      agentMessage('async only', 'final_answer', 'async'),
      agentMessage('commentary only', 'commentary')
    ])]
    runtime(chats, child, { hasBackgroundWork: true })
    await settle()

    expect(parent.notify).not.toHaveBeenCalled()
    expect(chats.holdsConnection(child.connection)).toBe(true)
    expect(chats.holdsConnection(secondWindow.connection)).toBe(false)
    expect(chats.needsProjectConnection(CHILD.projectId)).toBe(true)

    chats.handleNotification(child.connection, 'thread/renamed', { threadId: CHILD.threadId, displayName: 'Renamed' })
    parent.notify.mockResolvedValue({ queued: false })
    runtime(chats, child, { hasBackgroundWork: false })
    runtime(chats, secondWindow, { hasBackgroundWork: false })
    await settle()
    runtime(chats, child, { hasBackgroundWork: false })
    await settle()

    expect(parent.notify).toHaveBeenCalledExactlyOnceWith({
      threadId: PARENT.threadId,
      notificationId: expect.any(String),
      label: 'Renamed',
      refId: CHILD.threadId,
      status: 'completed',
      project: CHILD.projectName,
      summary: expect.stringContaining(CHILD.projectName),
      result: expect.stringMatching(/^a{1000}/)
    })
    expect(chats.find(PARENT, CHILD.threadId)?.status).toBe('completed')
    expect(chats.holdsConnection(child.connection)).toBe(false)
    expect(chats.needsProjectConnection(CHILD.projectId)).toBe(false)
  })

  it('reports approval, input, and plan waits without re-reporting a repeated snapshot', async () => {
    const { chats, parent, child } = await fixture()
    runtime(chats, child, { activeTurnId: 'turn', waitingOnApproval: true })
    runtime(chats, child, { activeTurnId: 'turn', waitingOnApproval: true })
    runtime(chats, child, { activeTurnId: 'turn', waitingOnInput: true })
    await settle()
    expect(chats.holdsConnection(child.connection)).toBe(true)
    expect(chats.list(PARENT)[0].status).toBe('waitingForInput')

    child.state.turns = [turn('turn', 'completed', [agentMessage('Here is the plan.')])]
    runtime(chats, child, { waitingOnPlanConfirmation: true })
    await settle()
    runtime(chats, child, { waitingOnPlanConfirmation: true })
    await settle()

    const reports = parent.notify.mock.calls.map(([value]) => value as { status: string; notificationId: string; result?: string })
    expect(reports.map(report => report.status)).toEqual(['waitingForInput', 'waitingForInput', 'completed', 'waitingForInput'])
    expect(new Set(reports.map(report => report.notificationId)).size).toBe(4)
    expect(reports.at(-1)?.result).toBe('Here is the plan.')
    expect(chats.holdsConnection(child.connection)).toBe(true)
  })

  it('reports what a waiting approval or question asks', async () => {
    const { chats, parent, child } = await fixture()
    child.state.items = [
      { turnId: 'turn', item: { type: 'approvalRequest', payload: { approvalType: 'shell', operation: 'pnpm build --force', target: '/repo', reason: 'Needs a clean build' } } },
      { turnId: 'turn', item: { type: 'userInputRequest', payload: { questions: [{ question: 'Which images?', isOther: false, options: [{ label: 'Unchanged', description: 'Matches the fix' }, { label: 'Small' }] }] } } }
    ]
    runtime(chats, child, { activeTurnId: 'turn', waitingOnApproval: true })
    runtime(chats, child, { activeTurnId: 'turn', waitingOnInput: true })
    await settle()
    await settle()

    const results = parent.notify.mock.calls.map(([value]) => (value as { result?: string }).result)
    expect(results).toEqual([
      'Approval: shell\nOperation: pnpm build --force\nTarget: /repo\nReason: Needs a clean build',
      'Question: Which images?\n1. Unchanged - Matches the fix\n2. Small'
    ])
  })

  it('reports a question the chat ended with and counts a blocking one as waiting until a newer Turn starts', async () => {
    const { chats, parent, child } = await fixture()
    runtime(chats, child, { activeTurnId: 'asks', running: true })
    await settle()
    child.state.turns = [turn('asks', 'completed', [
      wrapUp({ recap: 'Both stores work.', ask: 'Which store?', actions: [{ label: 'Postgres' }, { label: 'SQLite' }], blocked: true }),
      agentMessage('x'.repeat(3_000))
    ])]
    runtime(chats, child, { running: false })
    await settle()
    await settle()

    const report = parent.notify.mock.calls[0][0] as { status: string; result: string }
    expect(report.status).toBe('waitingForInput')
    expect(report.result).toMatch(/^Question: Which store\?\n1\. Postgres\n2\. SQLite\n/)
    expect(report.result.length).toBeLessThanOrEqual(2_000)
    expect(chats.find(PARENT, CHILD.threadId)).toMatchObject({ status: 'waitingForInput', waitingFor: 'question', question: 'Which store?' })
    expect(chats.holdsConnection(child.connection)).toBe(false)

    runtime(chats, child, { activeTurnId: 'answered', running: true })
    expect(chats.find(PARENT, CHILD.threadId)).toMatchObject({ status: 'running' })
    expect(chats.find(PARENT, CHILD.threadId)?.question).toBeUndefined()
    await settle()

    child.state.turns = [turn('answered', 'completed', [
      wrapUp({ recap: 'Done.', ask: 'Commit it?', actions: [{ label: 'Commit' }] }), agentMessage('Cache added.')
    ])]
    runtime(chats, child, { running: false })
    await settle()
    await settle()
    expect(parent.notify.mock.calls[1][0]).toMatchObject({ status: 'completed', result: expect.stringContaining('Question: Commit it?') })
    expect(chats.find(PARENT, CHILD.threadId)).toMatchObject({ status: 'completed' })
  })

  it('closes the parent question its report raised once the chat starts a newer Turn', async () => {
    const { chats, parent, child } = await fixture()
    const questions = new Map([[PARENT.threadId, 'woken']])
    chats.setParentQuestions({
      get: (threadId) => questions.has(threadId) ? { turnId: questions.get(threadId)! } : undefined,
      clear: (threadId) => { questions.delete(threadId) }
    })
    runtime(chats, child, { running: false })
    parent.state.items = [{ turnId: 'woken', item: userMessage({ triggerKind: 'thread', triggerRefId: 'another-chat' } as object) }]
    runtime(chats, child, { activeTurnId: 'first', running: true })
    await settle()
    expect(questions.has(PARENT.threadId)).toBe(true)

    runtime(chats, child, { running: false })
    parent.state.items = [{ turnId: 'woken', item: userMessage({ triggerKind: 'thread', triggerRefId: CHILD.threadId } as object) }]
    runtime(chats, child, { activeTurnId: 'answered', running: true })
    await settle()
    expect(questions.has(PARENT.threadId)).toBe(false)
  })

  it('tracks unfinished step progress and todos, clearing both when the plan is done', async () => {
    const { chats, child } = await fixture()
    const update = (status: string) => chats.handleNotification(child.connection, 'plan/updated', {
      threadId: CHILD.threadId,
      todos: [
        { id: '1', content: 'Verify build', status },
        { id: '2', content: 'Read code', status: 'completed' }
      ]
    })
    update('pending')
    expect(chats.find(PARENT, CHILD.threadId)?.progress).toEqual({ step: 0, done: 1, total: 2 })
    expect(chats.find(PARENT, CHILD.threadId)?.todos).toEqual([
      { id: '1', content: 'Verify build', status: 'pending' },
      { id: '2', content: 'Read code', status: 'completed' }
    ])
    update('completed')
    expect(chats.find(PARENT, CHILD.threadId)?.progress).toBeUndefined()
    expect(chats.find(PARENT, CHILD.threadId)?.todos).toBeUndefined()
  })

  it('describes where the chat stands as it works, waits, and ends', async () => {
    const { chats, child } = await fixture()
    const detail = () => chats.find(PARENT, CHILD.threadId)?.detail
    runtime(chats, child, { activeTurnId: 'turn', running: true })
    await settle()
    expect(detail()).toBeUndefined()

    child.state.header.plan = { todos: [
      { content: 'Read the code', status: 'completed' },
      { content: 'Run the tests', status: 'in_progress' }
    ] }
    chats.handleNotification(child.connection, 'plan/updated', { threadId: CHILD.threadId, ...child.state.header.plan })
    expect(detail()).toBe('Run the tests')
    expect(chats.find(PARENT, CHILD.threadId)?.progress).toEqual({ step: 1, done: 1, total: 2 })

    child.state.items = [{ turnId: 'turn', item: { type: 'approvalRequest', payload: { operation: 'npm publish', target: '/repo' } } }]
    runtime(chats, child, { activeTurnId: 'turn', waitingOnApproval: true })
    await settle()
    expect(detail()).toBe('npm publish /repo')

    runtime(chats, child, { activeTurnId: 'turn', running: true })
    expect(detail()).toBe('Run the tests')

    child.state.turns = [turn('turn', 'completed', [wrapUp({ recap: '发布完成。还没验证。' }), agentMessage('**Published** it. More.')])]
    runtime(chats, child, { running: false })
    await settle()
    expect(detail()).toBe('发布完成')

    child.state.turns = [turn('next', 'completed', [agentMessage('**Published** `0.18.2` to npm. More.')])]
    runtime(chats, child, { activeTurnId: 'next', running: true })
    runtime(chats, child, { running: false })
    await settle()
    expect(detail()).toBe('Published 0.18.2 to npm')
  })

  it('keeps the latest valid message across reasoning, tool calls, and turns without a final reply', async () => {
    const { chats, child } = await fixture()
    const detail = () => chats.find(PARENT, CHILD.threadId)?.detail
    runtime(chats, child, { activeTurnId: 'turn-1', running: true })
    await settle()
    expect(detail()).toBeUndefined()

    chats.handleNotification(child.connection, 'item/completed', {
      threadId: CHILD.threadId,
      item: { type: 'agentMessage', payload: { text: 'Checking the test output first. More detail.', phase: 'commentary' } }
    })
    expect(detail()).toBe('Checking the test output first')

    chats.handleNotification(child.connection, 'item/completed', {
      threadId: CHILD.threadId,
      item: { type: 'reasoningContent', payload: { text: 'Internal thought' } }
    })
    chats.handleNotification(child.connection, 'item/completed', {
      threadId: CHILD.threadId,
      item: { type: 'toolCall', payload: { toolName: 'Exec' } }
    })
    expect(detail()).toBe('Checking the test output first')

    child.state.turns = [turn('turn-1', 'completed', [agentMessage('Checking the test output first.', 'commentary')])]
    runtime(chats, child, { running: false })
    await settle()
    expect(detail()).toBe('Checking the test output first')

    child.state.turns = [turn('turn-2', 'stopped', [])]
    runtime(chats, child, { activeTurnId: 'turn-2', running: true })
    expect(detail()).toBe('Checking the test output first')
    runtime(chats, child, { running: false })
    await settle()
    expect(detail()).toBe('Checking the test output first')
  })

  it('falls back to the next pending step when no to-do is in progress', async () => {
    const { chats, child } = await fixture()
    runtime(chats, child, { activeTurnId: 'turn', running: true })
    await settle()
    chats.handleNotification(child.connection, 'plan/updated', {
      threadId: CHILD.threadId,
      todos: [
        { id: '1', content: 'Inspect logs', status: 'completed' },
        { id: '2', content: 'Patch the handler', status: 'pending' }
      ]
    })
    expect(chats.find(PARENT, CHILD.threadId)?.detail).toBe('Patch the handler')
    expect(chats.find(PARENT, CHILD.threadId)?.progress).toEqual({ step: 1, done: 1, total: 2 })
  })

  it('leaves out a question the next-step box did not show', async () => {
    const { chats, parent, child } = await fixture()
    runtime(chats, child, { activeTurnId: 'phone', running: true })
    await settle()
    child.state.turns = [turn('phone', 'completed', [
      wrapUp({ recap: 'Done.', ask: 'Which store?', actions: [{ label: 'Postgres' }], blocked: true }, false), agentMessage('Which store?')
    ])]
    runtime(chats, child, { running: false })
    await settle()
    await settle()
    expect(parent.notify.mock.calls[0][0]).toMatchObject({ status: 'completed', result: 'Which store?' })
  })

  it('catches up a missed ending and preserves an unacknowledged report across restart', async () => {
    const filePath = statePath()
    new DesktopLinkedChats(filePath).link(PARENT, CHILD)
    const child = appServer(CHILD)
    child.state.turns = [turn('missed', 'failed', [agentMessage('Final reply before failure')], '2026-10-10T02:00:00Z')]
    const disconnectedParent = appServer(PARENT)
    disconnectedParent.notify.mockRejectedValueOnce(new Error('disconnected after send'))

    const withoutAck = new DesktopLinkedChats(filePath)
    withoutAck.connected(child.connection)
    withoutAck.connected(disconnectedParent.connection)
    await settle()
    expect(withoutAck.needsProjectConnection(PARENT.projectId)).toBe(true)
    expect(disconnectedParent.notify).toHaveBeenCalledOnce()

    const reopened = new DesktopLinkedChats(filePath, undefined, undefined, IMMEDIATE)
    const parent = appServer(PARENT)
    reopened.connected(parent.connection)
    await settle()
    expect(parent.notify).toHaveBeenCalledExactlyOnceWith(disconnectedParent.notify.mock.calls[0][0])
    expect(parent.notify.mock.calls[0][0]).toMatchObject({
      status: 'failed', result: 'Final reply before failure'
    })
    expect(reopened.needsProjectConnection(PARENT.projectId)).toBe(false)

    reopened.connected(child.connection)
    await settle()
    expect(parent.notify).toHaveBeenCalledOnce()

    reopened.disconnected(child.connection)
    child.state.turns = [turn('older', 'completed', [], '2026-10-10T01:00:00Z')]
    reopened.connected(child.connection)
    await settle()
    expect(parent.notify).toHaveBeenCalledOnce()
  })

  it('retries a missed acknowledgment on the same connection and preserves the report id', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const chats = new DesktopLinkedChats(null)
      const parent = appServer(PARENT)
      const child = appServer(CHILD)
      child.state.turns = [turn('completed', 'completed')]
      chats.link(PARENT, CHILD)
      chats.connected(child.connection)
      await settle()

      parent.readHeader.mockRejectedValueOnce(new JsonRpcError(-32001, 'Server overloaded'))
      parent.notify.mockRejectedValueOnce(new RequestTimeoutError('turn/notify', 1000))
      parent.notify.mockResolvedValue({ queued: false })
      chats.connected(parent.connection)
      await settle()
      expect(parent.notify).not.toHaveBeenCalled()

      await vi.advanceTimersToNextTimerAsync()
      expect(parent.notify).toHaveBeenCalledOnce()

      await vi.advanceTimersToNextTimerAsync()
      expect(parent.notify.mock.calls).toEqual([
        [expect.objectContaining({ status: 'completed', notificationId: expect.any(String) })],
        parent.notify.mock.calls[0]
      ])
      expect(chats.needsProjectConnection(PARENT.projectId)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the caller stop separately from an unrelated cancellation', async () => {
    const { chats, parent, child } = await fixture()
    const link = chats.find(PARENT, CHILD.threadId)!
    chats.markStopped(link, 'first')
    runtime(chats, child, { activeTurnId: 'first', running: true })
    child.state.turns = [turn('first', 'cancelled')]
    runtime(chats, child, {})
    await settle()

    chats.markStopped(link, 'second')
    chats.clearStopped(link, 'second')
    runtime(chats, child, { activeTurnId: 'second', running: true })
    child.state.turns.unshift(turn('second', 'cancelled'))
    runtime(chats, child, {})
    await settle()

    expect(parent.notify.mock.calls.map(([params]) => params)).toEqual([
      expect.objectContaining({ status: 'stopped', summary: expect.stringContaining('was stopped by this chat') }),
      expect.objectContaining({ status: 'stopped', summary: expect.stringContaining('was cancelled') })
    ])
    expect(chats.list(PARENT)[0].status).toBe('stopped')
  })

  it('does not replace live waiting state with an older reconnect header', async () => {
    const chats = new DesktopLinkedChats(null, undefined, undefined, IMMEDIATE)
    const parent = appServer(PARENT)
    const child = appServer(CHILD)
    let finish!: () => void
    child.readHeader.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ thread: { status: 'active', runtime: {}, displayName: 'Old title' } })
    }))
    chats.link(PARENT, CHILD)
    chats.connected(parent.connection)
    chats.connected(child.connection)
    chats.handleNotification(child.connection, 'thread/renamed', { threadId: CHILD.threadId, displayName: 'Live title' })
    runtime(chats, child, { activeTurnId: 'active', waitingOnApproval: true })
    finish()
    await settle()

    expect(chats.holdsConnection(child.connection)).toBe(true)
    expect(chats.list(PARENT)[0]).toMatchObject({ child: { title: 'Live title' }, status: 'waitingForInput' })
    expect(parent.notify).toHaveBeenCalledOnce()
  })

  it('still finds an ending when a newer Turn starts before the history response', async () => {
    const { chats, parent, child } = await fixture()
    let finish!: () => void
    child.readTurns.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: child.state.turns })
    }))
    runtime(chats, child, { activeTurnId: 'earlier', running: true })
    runtime(chats, child, {})
    await settle()
    runtime(chats, child, { activeTurnId: 'newer', running: true })
    child.state.turns = [turn('newer', 'running'), turn('earlier', 'completed')]
    finish()
    await settle()

    expect(parent.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'completed' }))
    expect(chats.find(PARENT, CHILD.threadId)?.status).toBe('running')
    expect(chats.holdsConnection(child.connection)).toBe(true)
  })

  it('transfers observation to the next window without accepting stale history', async () => {
    const { chats, parent, child } = await fixture()
    const secondWindow = appServer(CHILD)
    let finish!: () => void
    child.readTurns.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: [turn('obsolete', 'completed')] })
    }))
    runtime(chats, child, { activeTurnId: 'current', running: true })
    runtime(chats, child, {})
    await settle()
    chats.connected(secondWindow.connection)
    chats.disconnected(child.connection)
    secondWindow.state.turns = [turn('current', 'failed')]
    finish()
    await settle()

    expect(parent.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'failed' }))
    expect(chats.find(PARENT, CHILD.threadId)?.status).toBe('failed')
  })

  it('settles waiting-for-user notifications before waking parent and cancels if resolved quickly', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const chats = new DesktopLinkedChats(null, undefined, undefined, { waitSettleMs: 10_000, completionBatchMs: 0 })
      const parent = appServer(PARENT)
      const child = appServer(CHILD)
      chats.link(PARENT, CHILD)
      chats.connected(parent.connection)
      chats.connected(child.connection)
      await settle()

      runtime(chats, child, { activeTurnId: 't-quick', waitingOnApproval: true })
      await vi.advanceTimersByTimeAsync(4_000)
      expect(parent.notify).not.toHaveBeenCalled()

      runtime(chats, child, { activeTurnId: 't-quick', running: true })
      await vi.advanceTimersByTimeAsync(10_000)
      expect(parent.notify).not.toHaveBeenCalled()

      runtime(chats, child, { activeTurnId: 't-stuck', waitingOnInput: true })
      await vi.advanceTimersByTimeAsync(10_000)
      await settle()
      expect(parent.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'waitingForInput' }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a Turn the person took part in without waking the parent', async () => {
    const { chats, parent, child } = await fixture()
    const brief = { turnTrigger: 'agentCreateThread', parentThreadId: PARENT.threadId, parentTurnId: 'turn_001' }
    const finish = async (id: string, origin: object, items: Array<{ type: string; payload: object }>) => {
      runtime(chats, child, { activeTurnId: id, running: true })
      child.state.turns = [{ ...turn(id, 'completed', items), ...origin }]
      runtime(chats, child, { running: false })
      await settle()
      await settle()
    }

    await finish('brief', brief, [userMessage(), agentMessage('Brief done')])
    await finish('automation', { turnTrigger: 'automation' }, [userMessage({ triggerKind: 'automation' }), agentMessage('Automation done')])
    await finish('composer', { turnTrigger: 'user' }, [userMessage(), agentMessage('Person done')])
    await finish('steered', brief, [userMessage(), userMessage({ deliveryMode: 'guidance' }), agentMessage('Steered done')])

    const reports = parent.notify.mock.calls.map(([params]) => params as { result?: string; wake?: boolean; summary: string })
    expect(reports.map(({ result, wake }) => [result, wake])).toEqual([
      ['Brief done', undefined],
      ['Automation done', undefined],
      ['Person done', false],
      ['Steered done', false]
    ])
    expect(reports[2].summary).toContain('already seen')

    runtime(chats, child, { activeTurnId: 'asks', running: true })
    child.state.turns = [{ ...turn('asks', 'waitingApproval', [userMessage()]), turnTrigger: 'nextStep' }]
    runtime(chats, child, { activeTurnId: 'asks', waitingOnApproval: true })
    await settle()
    await settle()
    expect(parent.notify).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'waitingForInput', wake: false }))
  })

  it("wakes the parent for every Turn of a followed chat, including the person's own", async () => {
    const chats = new DesktopLinkedChats(null, undefined, undefined, IMMEDIATE)
    const parent = appServer(PARENT)
    const child = appServer(CHILD)
    chats.follow(PARENT, CHILD)
    chats.connected(parent.connection)
    chats.connected(child.connection)
    await settle()

    runtime(chats, child, { activeTurnId: 'composer', running: true })
    child.state.turns = [{ ...turn('composer', 'completed', [userMessage(), agentMessage('Person done')]), turnTrigger: 'user' }]
    runtime(chats, child, { running: false })
    await settle()
    await settle()
    expect(parent.notify).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'completed', result: 'Person done' }))
    expect(parent.notify.mock.lastCall?.[0]).not.toHaveProperty('wake')

    runtime(chats, child, { activeTurnId: 'asks', running: true })
    child.state.turns = [{ ...turn('asks', 'waitingApproval', [userMessage()]), turnTrigger: 'user' }]
    runtime(chats, child, { activeTurnId: 'asks', waitingOnApproval: true })
    await settle()
    await settle()
    expect(parent.notify).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'waitingForInput' }))
    expect(parent.notify.mock.lastCall?.[0]).not.toHaveProperty('wake')
  })

  it("reports background terminals that outlive the chat's Turn and keeps watching until they end", async () => {
    const { chats, parent, child } = await fixture()
    runtime(chats, child, { activeTurnId: 'tests', running: true })
    child.state.terminals = [{ threadId: CHILD.threadId, sessionId: 'dotnet-test', status: 'running', isBackground: true }]
    child.state.turns = [turn('tests', 'completed', [agentMessage('Tests are running in the background.')])]
    runtime(chats, child, { running: false })
    await settle()
    await settle()

    expect(parent.notify).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'completed',
      summary: expect.stringContaining('1 background terminal running')
    }))
    expect(child.connection.request).toHaveBeenCalledWith('terminal/list', { threadId: CHILD.threadId, activityOnly: true })
    expect(chats.find(PARENT, CHILD.threadId)).toMatchObject({ status: 'completed', backgroundTerminals: 1 })
    expect(chats.holdsConnection(child.connection)).toBe(true)

    const completed = { ...child.state.terminals[0], status: 'completed' }
    child.state.terminals = []
    chats.handleNotification(child.connection, 'terminal/completed', { terminal: completed })
    await settle()
    await settle()
    expect(chats.find(PARENT, CHILD.threadId)?.backgroundTerminals).toBeUndefined()
    expect(chats.holdsConnection(child.connection)).toBe(false)
  })

  it('batches parallel sibling completions into a single parent wake-up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const chats = new DesktopLinkedChats(null, undefined, undefined, { waitSettleMs: 0, completionBatchMs: 1_500 })
      const parent = appServer(PARENT)
      const childA = appServer(CHILD)
      const childBRef: LinkedChatChild = {
        threadId: 'child-b', projectId: 'repo-b', workspacePath: '/repo-b', projectName: 'Repo B', title: 'Task B'
      }
      const childB = appServer(childBRef)
      chats.link(PARENT, CHILD)
      chats.link(PARENT, childBRef)
      chats.connected(parent.connection)
      chats.connected(childA.connection)
      chats.connected(childB.connection)
      await settle()

      runtime(chats, childA, { activeTurnId: 'a1', running: true })
      childB.state.header.runtime = { activeTurnId: 'b1', running: true }
      chats.handleNotification(childB.connection, 'thread/status/changed', {
        threadId: childBRef.threadId, runtime: { activeTurnId: 'b1', running: true }
      })
      await settle()

      childA.state.turns = [turn('a1', 'completed', [agentMessage(`Done A ${'a'.repeat(5_000)}`)])]
      runtime(chats, childA, { running: false })
      await settle()
      expect(parent.notify).not.toHaveBeenCalled()

      childB.state.turns = [turn('b1', 'completed', [agentMessage('Done B')])]
      childB.state.header.runtime = { running: false }
      chats.handleNotification(childB.connection, 'thread/status/changed', {
        threadId: childBRef.threadId, runtime: { running: false }
      })
      await settle()
      expect(parent.notify).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1_500)
      await settle()
      expect(parent.notify).toHaveBeenCalledOnce()
      expect(parent.notify.mock.calls[0][0]).toMatchObject({
        threadId: PARENT.threadId,
        status: 'completed',
        label: '2 chats finished',
        result: expect.stringContaining('Done A')
      })
      const { result } = parent.notify.mock.calls[0][0] as { result: string }
      expect(result).toContain('Done B')
      expect(result.length).toBeLessThanOrEqual(2_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('holds reports while parent is paused and drains them on resume, and clears links on removeForParent', async () => {
    let paused = true
    const chats = new DesktopLinkedChats(null, undefined, undefined, {
      ...IMMEDIATE,
      isParentPaused: (p) => p.threadId === PARENT.threadId && paused
    })
    const parent = appServer(PARENT)
    const child = appServer(CHILD)
    chats.link(PARENT, CHILD)
    chats.connected(parent.connection)
    chats.connected(child.connection)
    await settle()

    child.state.turns = [turn('done-while-paused', 'completed', [agentMessage('Queued reply')])]
    runtime(chats, child, { running: false })
    await settle()
    expect(parent.notify).not.toHaveBeenCalled()

    paused = false
    chats.flushParent(PARENT.threadId)
    await settle()
    expect(parent.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: 'completed',
      result: 'Queued reply'
    }))

    expect(chats.removeForParent(PARENT.threadId)).toBe(true)
    expect(chats.list(PARENT)).toEqual([])
  })
})

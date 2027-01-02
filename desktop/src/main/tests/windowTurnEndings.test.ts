import { beforeEach, expect, it, vi } from 'vitest'
import { AttentionClaims } from '../attentionClaims'
import { createDesktopNotification, withdrawChatNotification } from '../desktopNotification'
import { observeChatNotifications } from '../windows/windowTurnEndings'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'

vi.mock('../desktopNotification', () => ({
  createDesktopNotification: vi.fn(() => ({ show: vi.fn() })),
  withdrawChatNotification: vi.fn()
}))
vi.mock('../windows/windowNodeReplMcp', () => ({ isCurrentWorkspaceRequestSource: vi.fn() }))

const THREAD = 'thread_1'

function setup(options: {
  kind?: 'local' | 'remote'
  tray?: boolean
  focused?: boolean
  question?: string
  settings?: Record<string, unknown>
  turn?: Record<string, unknown>
  goal?: string
  viewing?: boolean
} = {}) {
  const sendRequest = vi.fn(async (method: string) => method === 'thread/goal/get'
    ? { goal: options.goal ? { status: options.goal } : null }
    : { data: [{ id: 'turn_1', status: 'completed', ...options.turn }] })
  const entry = {
    key: 'project',
    kind: options.kind ?? 'remote',
    role: 'foreground',
    workspacePath: '/source',
    client: { sendRequest },
    threads: [{ id: THREAD, displayName: 'Fix login', runtime: { running: true, activeTurnId: 'turn_1' } }]
  } as unknown as WorkspaceConnectionEntry
  const notifyWrapUpQuestion = vi.fn()
  const ctx = {
    settings: { locale: 'en', notifications: options.settings },
    userInputAutoResolution: { isViewing: () => options.viewing === true },
    workspaceConnections: new Map([[entry.key, entry]]),
    mainWindow: { isDestroyed: () => false, isFocused: () => options.focused === true },
    notifyWrapUpQuestion,
    app: {
      hasTray: () => options.tray !== false,
      tasks: { turnQuestion: () => options.question && { callId: options.question } },
      attentionClaims: new AttentionClaims()
    }
  } as unknown as DesktopWindowRuntime
  ctx.app.windows = new Map([[1, ctx]])
  const end = async (runtime: Record<string, unknown> = { running: false }) => {
    observeChatNotifications(ctx, entry, 'thread/status/changed', { threadId: THREAD, runtime })
    await new Promise((resolve) => setTimeout(resolve))
  }
  return { ctx, entry, end, sendRequest, notifyWrapUpQuestion }
}

beforeEach(() => { vi.mocked(createDesktopNotification).mockClear() })

it('notifies once about a remote turn ending and leaves local ones to the tray', async () => {
  const remote = setup()
  await remote.end()
  await remote.end()
  expect(createDesktopNotification).toHaveBeenCalledOnce()

  const local = setup({ kind: 'local' })
  await local.end()
  expect(local.sendRequest).not.toHaveBeenCalled()

  await setup({ kind: 'local', tray: false }).end()
  expect(createDesktopNotification).toHaveBeenCalledTimes(2)
})

it.each([
  ['background work continues', {}, { running: false, hasBackgroundWork: true }],
  ['the turn still runs', {}, { running: true, waitingOnApproval: true }],
  ['the user stopped it', { turn: { status: 'cancelled' } }, undefined],
  ['another turn already started', { turn: { id: 'turn_2', status: 'running' } }, undefined],
  ['an automation started it', { turn: { items: [{ type: 'userMessage', payload: { triggerKind: 'automation' } }] } }, undefined],
  ['a goal continues it', { goal: 'active' }, undefined],
  ['its project is focused', { focused: true }, undefined],
  ['task completion is off', { settings: { taskCompletionMode: 'never' } }, undefined]
])('stays silent when %s', async (_name, options, runtime) => {
  await setup(options).end(runtime)
  expect(createDesktopNotification).not.toHaveBeenCalled()
})

it('reports a failure even while background work continues', async () => {
  await setup({ turn: { status: 'failed' } }).end({ running: false, hasBackgroundWork: true })
  expect(createDesktopNotification).toHaveBeenCalledOnce()
})

it('puts a question ahead of completion unless question notifications are off', async () => {
  const asking = setup({ question: 'call_1' })
  await asking.end()
  expect(asking.notifyWrapUpQuestion).toHaveBeenCalledExactlyOnceWith(THREAD, 'turn_1', 'call_1')
  expect(createDesktopNotification).not.toHaveBeenCalled()

  const questionsOff = setup({ question: 'call_1', settings: { questions: false } })
  await questionsOff.end()
  expect(questionsOff.notifyWrapUpQuestion).not.toHaveBeenCalled()
  expect(createDesktopNotification).toHaveBeenCalledOnce()
})

it('treats a waiting plan as an approval request', async () => {
  const plan = { running: false, waitingOnPlanConfirmation: true }
  await setup({ settings: { approvalRequests: false } }).end(plan)
  expect(createDesktopNotification).not.toHaveBeenCalled()

  await setup({ turn: { items: [{ type: 'userMessage', payload: { triggerKind: 'automation' } }] } }).end(plan)
  const otherWindow = setup()
  otherWindow.ctx.app.windows.set(2, { userInputAutoResolution: { isViewing: () => true } } as unknown as DesktopWindowRuntime)
  await otherWindow.end(plan)
  expect(createDesktopNotification).not.toHaveBeenCalled()

  await setup({ settings: { taskCompletionMode: 'never' } }).end(plan)
  expect(createDesktopNotification).toHaveBeenCalledOnce()
})

it('says what the turn replied or why it failed', async () => {
  const items = [{ type: 'agentMessage', payload: { text: 'Fixed the **login**' } }]
  await setup({ turn: { items }, goal: 'complete' }).end()
  await setup({ turn: { status: 'failed', error: 'Rate limit reached', items }, goal: 'active' }).end()
  expect(vi.mocked(createDesktopNotification).mock.calls.map(([options]) => [options.title, options.body])).toEqual([
    ['Fix login', 'Fixed the login'],
    ['Fix login', 'Rate limit reached']
  ])
})

it.each([
  ['the request is answered', 'thread/status/changed', { runtime: { running: true } }, false, ['answered', 'nextTurn']],
  ['the chat still waits', 'thread/status/changed', { runtime: { running: true, waitingOnApproval: true } }, false, ['nextTurn']],
  ['the turn ends', 'thread/status/changed', { runtime: { running: false } }, false, ['answered', 'turnEnd']],
  ['the chat is read elsewhere', 'thread/readState/changed', { readState: { firstUnread: null } }, false, ['viewed', 'answered', 'nextTurn', 'turnEnd']],
  ['the chat is read in view', 'thread/readState/changed', { readState: { firstUnread: null } }, true, []],
  ['a result arrives', 'thread/readState/changed', { readState: { firstUnread: { type: 'turn' } } }, false, []]
])('withdraws outdated notifications when %s', (_name, method, params, viewing, expected) => {
  const { ctx, entry } = setup({ kind: 'local', viewing })
  vi.mocked(withdrawChatNotification).mockClear()
  observeChatNotifications(ctx, entry, method, { threadId: THREAD, ...params })
  const call = vi.mocked(withdrawChatNotification).mock.calls[0]
  const settled = call ? call[1] ?? (() => true) : () => false
  expect((['viewed', 'answered', 'nextTurn', 'turnEnd'] as const).filter((until) => settled(until))).toEqual(expected)
})

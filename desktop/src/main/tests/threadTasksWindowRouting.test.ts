import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>())
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, listener: (...args: any[]) => any) => handlers.set(channel, listener),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: vi.fn(), removeListener: vi.fn()
  }
}))

import { createWindowIpcMain } from '../windowIpc'
import { registerThreadTasksIpc } from '../threadTasks/threadTasksIpc'
import { DesktopThreadTasks } from '../threadTasks/threadTaskService'
import { ThreadTaskStore } from '../threadTasks/threadTaskStore'
import type { ThreadTaskConnection } from '../threadTasks/childThreads'

const releases: Array<() => void> = []
afterEach(() => releases.splice(0).forEach((release) => release()))

function owner(id: number, workspacePath: string, tasks: DesktopThreadTasks, ensureOwnedThread = vi.fn()) {
  const sender = Object.assign(new EventEmitter(), { id, isDestroyed: () => false })
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents: sender })
  const scope = createWindowIpcMain(window as never)
  releases.push(scope.dispose)
  const request = vi.fn(async (method: string) => method === 'thread/start'
    ? { thread: { id: `child-${id}` } } : { turn: { id: `turn-${id}` } })
  const connection = { ownerId: id, workspacePath, request } as ThreadTaskConnection
  registerThreadTasksIpc({ tasks, ownedThreads: {} as never, getConnection: () => connection, ensureOwnedThread, sendOwnedMessage: vi.fn() }, scope)
  return { scope, connection, request, ensureOwnedThread, invoke: (channel: string, params: unknown) => handlers.get(channel)?.({ sender }, params) }
}

function sharedTasks() {
  return new DesktopThreadTasks({ store: new ThreadTaskStore(null), getNewTaskPrompt: () => 'ask' })
}

const proposal = (threadId: string, workspacePath: string) => ({ threadId, workspacePath, title: threadId, prompt: `Do ${threadId}`, defaults: {} })

describe('window-owned thread task requests', () => {
  it('reconciles waiting state before returning the IPC snapshot', async () => {
    const tasks = sharedTasks()
    const window = owner(5, '/workspace', tasks)
    tasks.stageQuestion('thread', 'turn-1', 'call-1')
    tasks.handleNotification('turn/completed', { threadId: 'thread', turnId: 'turn-1' })
    window.request.mockResolvedValueOnce({ data: [{ id: 'turn-2', status: 'completed' }] } as never)

    await expect(window.invoke('threadTasks:list', 'thread')).resolves.toEqual({ threadId: 'thread', tasks: [] })

    expect(tasks.snapshot('thread').question).toBeUndefined()
    expect(window.request).toHaveBeenCalledWith('thread/turns/list', expect.objectContaining({ threadId: 'thread', limit: 1 }))
  })

  it('uses each sender connection for concurrent proposal starts and closing one window leaves the other registered', async () => {
    const tasks = sharedTasks()
    const a = owner(1, '/workspace/a', tasks)
    const b = owner(2, '/workspace/b', tasks)
    const first = tasks.propose(proposal('thread-a', a.connection.workspacePath)).task
    const second = tasks.propose(proposal('thread-b', b.connection.workspacePath)).task
    await expect(a.invoke('threadTasks:list', 'thread-b')).resolves.toMatchObject({ tasks: [] })
    await expect(a.invoke('threadTasks:start', { threadId: 'thread-b', taskIds: [second.id] })).resolves.toMatchObject([{ ok: false }])
    expect(a.request).not.toHaveBeenCalled()

    const results = await Promise.all([
      a.invoke('threadTasks:start', { threadId: 'thread-a', taskIds: [first.id] }),
      b.invoke('threadTasks:start', { threadId: 'thread-b', taskIds: [second.id] })
    ])
    expect(results).toMatchObject([[{ ok: true, childThreadId: 'child-1' }], [{ ok: true, childThreadId: 'child-2' }]])
    a.scope.dispose()
    expect(() => a.invoke('threadTasks:list', 'thread-a')).toThrow()
    await expect(b.invoke('threadTasks:list', 'thread-b')).resolves.toMatchObject({ tasks: [{ childThreadId: 'child-2' }] })
  })

  it('abandons only the closing owner offers and lets another owner answer', async () => {
    const tasks = sharedTasks()
    const a = owner(3, '/workspace/a', tasks)
    const b = owner(4, '/workspace/b', tasks)
    const first = tasks.runOffer(a.connection, proposal('thread-a', a.connection.workspacePath), 'ask')
    const second = tasks.runOffer(b.connection, proposal('thread-b', b.connection.workspacePath), 'ask')
    const secondTask = tasks.snapshot('thread-b').tasks[0]
    tasks.abandonOffersForOwner(3)
    await expect(first).resolves.toMatchObject({ kind: 'abandoned' })
    expect(tasks.snapshot('thread-b').tasks[0].state).toBe('pending')
    await expect(b.invoke('threadTasks:answer-offer', { threadId: 'thread-b', taskId: secondTask.id, answer: { choice: 'here' } })).resolves.toEqual({ ok: true })
    await expect(second).resolves.toMatchObject({ kind: 'kept' })
  })

  it('forwards conductor space scope through threadTasks:owned-ensure', async () => {
    const tasks = sharedTasks()
    const ensureOwnedThread = vi.fn(async (request) => ({ ...request, space: request.space ?? null, threadId: 'space-1', workspacePath: '/chats', fingerprint: '' }))
    const win = owner(6, '/workspace', tasks, ensureOwnedThread)
    const appearance = { color: 'default', marker: { kind: 'icon', icon: 'folder' } } as const

    const preference = { model: 'review', reasoning: { enabled: true, effort: 'high', output: 'summary' }, speed: 'fast' }
    const conductorModel = { providerId: 'first', preference }
    const workerModel = { providerId: 'second', preference: { ...preference, model: 'implement' } }
    await win.invoke('threadTasks:owned-ensure', {
      pluginId: 'conductor',
      key: 'space:abc',
      space: 'conductor',
      title: 'Release 2.4',
      presentation: 'chat',
      scope: {
        name: ' Release 2.4 ', projectIds: ['p-web', 'p-web'], instructions: ' Ship Friday. ', appearance,
        conductorModel: { ...conductorModel, providerId: ' first ' }, workerModel
      },
      config: { developerInstructions: 'Coordinate.', approvalPolicy: 'autoApprove', sharedMemory: { id: 'space-other', own: true } }
    })

    expect(ensureOwnedThread).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Release 2.4',
      config: expect.objectContaining({ sharedMemory: { id: 'space-abc', own: true } }),
      scope: { name: 'Release 2.4', projectIds: ['p-web'], instructions: 'Ship Friday.', appearance, conductorModel, workerModel }
    }))
  })

  it.each([['conductor', false], ['other', true]] as const)('does not promote %s to space owner with own=%s', async (pluginId, own) => {
    const win = owner(8, '/workspace', sharedTasks())
    await win.invoke('threadTasks:owned-ensure', {
      pluginId, key: 'space:abc', title: 'Release', config: { sharedMemory: { id: 'space-abc', own } }
    })
    expect(win.ensureOwnedThread.mock.lastCall?.[0].config.sharedMemory).toBeUndefined()
  })

  it.each(['conductorModel', 'workerModel'])('rejects invalid scope.%s instead of clearing it', (role) => {
    const win = owner(7, '/workspace', sharedTasks())
    expect(() => win.invoke('threadTasks:owned-ensure', {
      pluginId: 'conductor', key: 'space:abc', title: 'Release',
      scope: { name: 'Release', projectIds: [], [role]: { providerId: 'first' } }
    })).toThrow(role)
    expect(win.ensureOwnedThread).not.toHaveBeenCalled()
  })
})

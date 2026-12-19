import { JsonRpcError } from '@dotcraft/sdk/wire'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { openThreadProject, clearOwnedThreadCheckInState } = vi.hoisted(() => ({
  openThreadProject: vi.fn(),
  clearOwnedThreadCheckInState: vi.fn()
}))

vi.mock('../windows/windowThreadProjects', () => ({ openThreadProject }))
vi.mock('../threadTasks/ownedThreadCheckIn', () => ({ clearOwnedThreadCheckInState }))

import { DesktopOwnedThreads } from '../threadTasks/ownedThreads'
import { applyConductorModel, deleteOwnedThread, prewarmOwnedChannelMcp } from '../threadTasks/ownedThreadsWindow'

async function createOwnedThread() {
  const ownedThreads = new DesktopOwnedThreads(null)
  const record = await ownedThreads.ensure(
    {
      pluginId: 'conductor',
      key: 'conductor',
      space: 'conductor',
      title: 'Conductor',
      presentation: 'chat',
      config: { developerInstructions: 'Coordinate.', approvalPolicy: 'autoApprove' }
    },
    {
      workspacePath: '/chats',
      request: async () => ({ thread: { id: 'thread-conductor-1' } }),
      createChatFolder: async () => '/chats/conductor'
    }
  )
  return { ownedThreads, record }
}

function createWindowRuntime() {
  const clearThread = vi.fn()
  const removeForParent = vi.fn()
  const ctx = {
    localProjectId: (path: string) => `local:${path}`,
    app: {
      ownedChannels: { clearThread },
      tasks: { linkedChats: { removeForParent } }
    }
  }
  return { ctx: ctx as never, clearThread, removeForParent }
}

describe('deleteOwnedThread', () => {
  beforeEach(() => {
    openThreadProject.mockReset()
    clearOwnedThreadCheckInState.mockReset()
  })

  it('deletes the backing thread and clears owned state', async () => {
    const { ownedThreads, record } = await createOwnedThread()
    const { ctx, clearThread, removeForParent } = createWindowRuntime()
    const sendRequest = vi.fn(async () => ({}))
    openThreadProject.mockResolvedValue({ client: { sendRequest } })

    await expect(deleteOwnedThread(ctx, ownedThreads, record.threadId)).resolves.toBe(true)

    expect(sendRequest).toHaveBeenCalledWith('thread/delete', { threadId: record.threadId })
    expect(ownedThreads.list()).toEqual([])
    expect(clearThread).toHaveBeenCalledWith(record.threadId)
    expect(removeForParent).toHaveBeenCalledWith(record.threadId)
    expect(clearOwnedThreadCheckInState).toHaveBeenCalledWith(ctx, record.threadId)
  })

  it('still clears stale owned state when the backing thread is already gone', async () => {
    const { ownedThreads, record } = await createOwnedThread()
    const { ctx, clearThread, removeForParent } = createWindowRuntime()
    const sendRequest = vi.fn(async () => {
      throw new JsonRpcError(-32010, 'Thread not found', { code: 'ThreadNotFound' })
    })
    openThreadProject.mockResolvedValue({ client: { sendRequest } })

    await expect(deleteOwnedThread(ctx, ownedThreads, record.threadId)).resolves.toBe(true)

    expect(ownedThreads.list()).toEqual([])
    expect(clearThread).toHaveBeenCalledWith(record.threadId)
    expect(removeForParent).toHaveBeenCalledWith(record.threadId)
    expect(clearOwnedThreadCheckInState).toHaveBeenCalledWith(ctx, record.threadId)
  })

  it('keeps owned state intact when thread/delete fails unexpectedly', async () => {
    const { ownedThreads, record } = await createOwnedThread()
    const { ctx, clearThread, removeForParent } = createWindowRuntime()
    const sendRequest = vi.fn(async () => {
      throw new Error('connection lost')
    })
    openThreadProject.mockResolvedValue({ client: { sendRequest } })

    await expect(deleteOwnedThread(ctx, ownedThreads, record.threadId)).rejects.toThrow('connection lost')

    expect(ownedThreads.list()).toHaveLength(1)
    expect(clearThread).not.toHaveBeenCalled()
    expect(removeForParent).not.toHaveBeenCalled()
    expect(clearOwnedThreadCheckInState).not.toHaveBeenCalled()
  })
})

describe('applyConductorModel', () => {
  const selection = {
    providerId: 'second',
    preference: { model: 'small', reasoning: { enabled: false, effort: 'medium', output: 'full' }, speed: 'standard' }
  }

  it('updates the existing conductor and clears its model overrides on inherit', async () => {
    const { ownedThreads, record } = await createOwnedThread()
    const ctx = { localProjectId: (path: string) => path, app: { ownedThreads } } as never
    const other = { developerInstructions: 'Coordinate.', approvalPolicy: 'autoApprove' }
    const sendRequest = vi.fn().mockResolvedValueOnce({ thread: { configuration: { ...other, model: 'old' } } })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ thread: { configuration: { ...other, providerId: 'second', ...selection.preference } } })
      .mockResolvedValueOnce({})
    openThreadProject.mockResolvedValue({ client: { sendRequest } })

    await applyConductorModel(ctx, selection)
    expect(sendRequest).toHaveBeenLastCalledWith('thread/config/update', {
      threadId: record.threadId, config: { ...other, providerId: 'second', ...selection.preference }
    })
    await applyConductorModel(ctx, null)
    expect(sendRequest).toHaveBeenLastCalledWith('thread/config/update', { threadId: record.threadId, config: other })
  })

  it('only propagates global changes to spaces without a conductor override', async () => {
    const model = { ...selection, preference: { ...selection.preference, speed: 'fast' } }
    const records = [
      { pluginId: 'conductor', threadId: 'inherited', scope: { workerModel: model } },
      { pluginId: 'conductor', threadId: 'custom', scope: { conductorModel: model } }
    ]
    const ctx = { localProjectId: (path: string) => path, app: { ownedThreads: { list: () => records } } } as never
    const sendRequest = vi.fn().mockResolvedValue({ thread: { configuration: { model: 'composer' } } })
    openThreadProject.mockResolvedValue({ client: { sendRequest } })

    await applyConductorModel(ctx, model)
    expect(sendRequest).toHaveBeenLastCalledWith('thread/config/update', {
      threadId: 'inherited', config: { providerId: 'second', ...model.preference }
    })
    await applyConductorModel(ctx, null)
    expect(sendRequest).toHaveBeenLastCalledWith('thread/config/update', { threadId: 'inherited', config: {} })
    expect(sendRequest).not.toHaveBeenCalledWith('thread/config/update', expect.objectContaining({ threadId: 'custom' }))
  })

  it('allows setting a default before opening the conductor without creating a thread', async () => {
    openThreadProject.mockClear()
    const ctx = { app: { ownedThreads: new DesktopOwnedThreads(null) } } as never
    await expect(applyConductorModel(ctx, selection)).resolves.toEqual(selection)
    expect(openThreadProject).not.toHaveBeenCalled()
  })
})

describe('prewarmOwnedChannelMcp', () => {
  it('prewarms ownedChannelMcp only when a chat-presentation owned thread exists and runtime is active', async () => {
    const { ownedThreads } = await createOwnedThread()
    const ensureStarted = vi.fn(async () => ({}))

    prewarmOwnedChannelMcp({
      runtimeIsStopping: () => false,
      app: { ownedThreads: new DesktopOwnedThreads(null), ownedChannelMcp: { ensureStarted } }
    } as never)
    expect(ensureStarted).not.toHaveBeenCalled()

    prewarmOwnedChannelMcp({
      runtimeIsStopping: () => true,
      app: { ownedThreads, ownedChannelMcp: { ensureStarted } }
    } as never)
    expect(ensureStarted).not.toHaveBeenCalled()

    prewarmOwnedChannelMcp({
      runtimeIsStopping: () => false,
      app: { ownedThreads, ownedChannelMcp: { ensureStarted } }
    } as never)
    expect(ensureStarted).toHaveBeenCalledTimes(1)
  })
})

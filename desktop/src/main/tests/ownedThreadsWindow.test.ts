import { JsonRpcError } from '@dotcraft/sdk/wire'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { openThreadProject, clearOwnedThreadCheckInState } = vi.hoisted(() => ({
  openThreadProject: vi.fn(),
  clearOwnedThreadCheckInState: vi.fn()
}))

vi.mock('../windows/windowThreadProjects', () => ({ openThreadProject }))
vi.mock('../threadTasks/ownedThreadCheckIn', () => ({ clearOwnedThreadCheckInState }))

import { DesktopOwnedThreads } from '../threadTasks/ownedThreads'
import { deleteOwnedThread, prewarmOwnedChannelMcp } from '../threadTasks/ownedThreadsWindow'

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

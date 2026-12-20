import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { JsonRpcError } from '@dotcraft/sdk/wire'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { openThreadProject, clearOwnedThreadCheckInState } = vi.hoisted(() => ({
  openThreadProject: vi.fn(),
  clearOwnedThreadCheckInState: vi.fn()
}))

vi.mock('node:os', async (importOriginal) => ({ ...await importOriginal<typeof import('node:os')>(), homedir: vi.fn() }))
vi.mock('../chatFoldersIpc', () => ({ createChatFolderFromSettings: async () => '/chats/conductor' }))
vi.mock('../windows/windowThreadProjects', () => ({ openThreadProject }))
vi.mock('../threadTasks/ownedThreadCheckIn', () => ({ clearOwnedThreadCheckInState }))

import { spaceSharedMemory } from '../../shared/ownedThreads'
import { createChildThread } from '../threadTasks/childThreads'
import { setConductorSpaceSource } from '../threadTasks/conductorSpaces'
import { DesktopOwnedThreads } from '../threadTasks/ownedThreads'
import {
  deleteOwnedMemoryFile,
  deleteOwnedThread,
  ensureOwnedThread,
  listOwnedMemory,
  prewarmOwnedChannelMcp,
  setOwnedThreadArchived,
  setOwnedThreadPaused
} from '../threadTasks/ownedThreadsWindow'
import { createHarness } from './threadTaskTestHelpers'

async function createOwnedThread(key = 'conductor', pluginId = 'conductor') {
  const ownedThreads = new DesktopOwnedThreads(null)
  const record = await ownedThreads.ensure(
    {
      pluginId,
      key,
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
    desktopThreadToolOptions: () => ({}),
    app: {
      ownedChannels: { clearThread },
      markOwnedChannelRead: vi.fn(),
      tasks: { linkedChats: { removeForParent, flushParent: vi.fn() } }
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

function automationServer(threadId: string) {
  const task = (id: string, status: string, targetThreadId = threadId) =>
    ({ id, version: 1, name: id, prompt: id, status, executionMode: 'thread', targetThreadId })
  const tasks = [task('running', 'active'), task('stopped', 'paused'), task('elsewhere', 'active', 'other')]
  let archived = false
  const methods: string[] = []
  const sendRequest = vi.fn(async (method: string, params?: unknown) => {
    const value = params as Record<string, any>
    methods.push(method)
    if (method === 'automation/list') return { automations: structuredClone(tasks) }
    if (method === 'thread/archive') archived = true
    if (method === 'thread/unarchive') archived = false
    if (method === 'automation/update') {
      const match = tasks.find((candidate) => candidate.id === value.automationId)!
      if (archived || match.version !== value.expectedVersion) throw new JsonRpcError(-32055, 'Conflict')
      Object.assign(match, value.automation, { version: match.version + 1 })
    }
    return {}
  })
  openThreadProject.mockResolvedValue({ client: { sendRequest } })
  return { methods, statuses: () => tasks.map((candidate) => candidate.status) }
}

describe('held scheduled tasks', () => {
  it('holds the running tasks of a paused thread and releases only those', async () => {
    const { ownedThreads, record } = await createOwnedThread()
    const { ctx } = createWindowRuntime()
    const server = automationServer(record.threadId)

    const paused = await setOwnedThreadPaused(ctx, ownedThreads, record.threadId, true)
    expect(paused).toMatchObject({ paused: true, heldTaskIds: ['running'] })
    expect(server.statuses()).toEqual(['paused', 'paused', 'active'])

    const resumed = await setOwnedThreadPaused(ctx, ownedThreads, record.threadId, false)
    expect(resumed?.heldTaskIds).toBeUndefined()
    expect(server.statuses()).toEqual(['active', 'paused', 'active'])
  })

  it('archives a space with its tasks held and keeps them held when it comes back paused', async () => {
    const { ownedThreads, record } = await createOwnedThread('space:a')
    const { ctx, removeForParent } = createWindowRuntime()
    const server = automationServer(record.threadId)

    await setOwnedThreadPaused(ctx, ownedThreads, record.threadId, true)
    await expect(setOwnedThreadArchived(ctx, ownedThreads, record.threadId, true)).resolves.toMatchObject({ archived: true })
    expect(removeForParent).toHaveBeenCalledWith(record.threadId)

    const restored = await setOwnedThreadArchived(ctx, ownedThreads, record.threadId, false)
    expect(restored?.archived).toBeUndefined()
    expect(server.statuses()).toEqual(['paused', 'paused', 'active'])

    await setOwnedThreadPaused(ctx, ownedThreads, record.threadId, false)
    await setOwnedThreadArchived(ctx, ownedThreads, record.threadId, true)
    expect(server.statuses()[0]).toBe('paused')
    await setOwnedThreadArchived(ctx, ownedThreads, record.threadId, false)
    expect(server.statuses()).toEqual(['active', 'paused', 'active'])
  })

  it('restores the space when archiving its thread fails', async () => {
    const { ownedThreads, record } = await createOwnedThread('space:a')
    const { ctx } = createWindowRuntime()
    const server = automationServer(record.threadId)
    const { client } = await openThreadProject()
    const send = client.sendRequest
    client.sendRequest = async (method: string, params?: unknown) => {
      if (method === 'thread/archive') throw new Error('connection lost')
      return send(method, params)
    }

    await expect(setOwnedThreadArchived(ctx, ownedThreads, record.threadId, true)).rejects.toThrow('connection lost')
    expect(ownedThreads.findByThreadId(record.threadId)?.archived).toBeUndefined()
    expect(server.statuses()).toEqual(['active', 'paused', 'active'])
  })
})

describe('space memory', () => {
  let root: string
  const sendRequest = vi.fn(async () => ({}))

  beforeEach(async () => {
    const home = await mkdtemp(join(tmpdir(), 'space-memory-'))
    vi.mocked(homedir).mockReturnValue(home)
    root = join(home, '.craft', 'shared-memory')
    sendRequest.mockClear()
    openThreadProject.mockReset().mockResolvedValue({ workspacePath: '/chats', client: { sendRequest } })
    return async () => {
      setConductorSpaceSource(null)
      await rm(home, { recursive: true, force: true })
    }
  })

  it('creates the owner directory before binding the thread', async () => {
    const { ctx } = createWindowRuntime()
    const directory = join(root, 'space-a', 'memory')
    const harness = createHarness({ handler: async (method, params) => {
      expect(method).toBe('thread/start')
      expect(params).toHaveProperty('config.sharedMemory', { id: 'space-a', own: true })
      expect((await stat(directory)).isDirectory()).toBe(true)
      return { thread: { id: 'space-owner' } }
    } })
    openThreadProject.mockResolvedValue({ workspacePath: '/chats', client: harness.client })
    await ensureOwnedThread(ctx, new DesktopOwnedThreads(null), {
      pluginId: 'conductor', key: 'space:a', title: 'A',
      config: { developerInstructions: '', sharedMemory: spaceSharedMemory('space:a', true) }
    })
  })

  it('binds only local workers without creating the store', async () => {
    const { ownedThreads, record } = await createOwnedThread('space:a')
    setConductorSpaceSource(ownedThreads)
    const harness = createHarness()
    for (const remote of [false, true]) {
      await createChildThread({ workspacePath: '/project', request: harness.client.sendRequest, remote }, {
        callerThreadId: record.threadId, defaults: {}, folderSeed: 'Check'
      })
    }
    const starts = harness.calls().map(([, params]) => params)
    expect(starts[0]).toHaveProperty('config.sharedMemory', { id: 'space-a', own: false })
    expect(starts[1]).not.toHaveProperty('config.sharedMemory')
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('removes only the selected space memory after its thread is deleted', async () => {
    const { ctx } = createWindowRuntime()
    const directory = join(root, 'space-a', 'memory')
    const other = join(root, 'space-b', 'memory')
    for (const path of [directory, other]) {
      await mkdir(path, { recursive: true })
      await writeFile(join(path, 'owners.md'), 'Owners')
    }
    await writeFile(join(directory, 'style.md'), 'Style')
    await writeFile(join(directory, 'MEMORY.md'), '- [Owners](owners.md) - who\n- [Style](style.md) - how\n')
    const { ownedThreads, record } = await createOwnedThread('space:a')
    const names = async () => (await listOwnedMemory(ownedThreads, record.threadId)).map((file) => file.fileName).sort()

    expect(await names()).toEqual(['MEMORY.md', 'owners.md', 'style.md'])
    await deleteOwnedMemoryFile(ownedThreads, record.threadId, '../../space-b/memory/owners.md')
    await deleteOwnedMemoryFile(ownedThreads, record.threadId, 'MEMORY.md')
    await deleteOwnedMemoryFile(ownedThreads, record.threadId, 'owners.md')
    expect(await names()).toEqual(['MEMORY.md', 'style.md'])
    expect(await readFile(join(directory, 'MEMORY.md'), 'utf8')).toBe('- [Style](style.md) - how\n')
    expect(openThreadProject).not.toHaveBeenCalled()

    sendRequest.mockRejectedValueOnce(new Error('connection lost'))
    await expect(deleteOwnedThread(ctx, ownedThreads, record.threadId)).rejects.toThrow('connection lost')
    expect(await readFile(join(directory, 'style.md'), 'utf8')).toBe('Style')

    const sibling = join(root, 'space-a', 'keep.txt')
    await writeFile(sibling, 'Keep')
    await deleteOwnedThread(ctx, ownedThreads, record.threadId)
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(sibling, 'utf8')).toBe('Keep')
    expect(await readFile(join(other, 'owners.md'), 'utf8')).toBe('Owners')
  })

  it('does not follow redirected directories, unsafe keys or another plugin into a space', async () => {
    const directory = join(root, 'space-b', 'memory')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'owners.md'), 'Owners')
    await symlink(join(root, 'space-b'), join(root, 'space-a'), 'junction')
    for (const [key, pluginId] of [
      ['space:a', 'conductor'],
      ['space:a/../space-b', 'conductor'],
      ['space:a\\..\\space-b', 'conductor'],
      ['space:b', 'other']
    ]) {
      const { ownedThreads, record } = await createOwnedThread(key, pluginId)
      expect(await listOwnedMemory(ownedThreads, record.threadId)).toEqual([])
      await deleteOwnedMemoryFile(ownedThreads, record.threadId, 'owners.md')
      await deleteOwnedThread(createWindowRuntime().ctx, ownedThreads, record.threadId)
    }
    await expect(readFile(join(directory, 'owners.md'), 'utf8')).resolves.toBe('Owners')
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

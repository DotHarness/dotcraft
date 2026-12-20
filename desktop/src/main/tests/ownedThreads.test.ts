import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JsonRpcError } from '@dotcraft/sdk/wire'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OwnedThreadRequest } from '../../shared/ownedThreads'
import { DesktopOwnedThreads, type OwnedThreadConnection } from '../threadTasks/ownedThreads'

const directories: string[] = []
afterEach(() => directories.splice(0).forEach(directory => rmSync(directory, { force: true, recursive: true })))

function statePath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'owned-threads-'))
  directories.push(directory)
  return join(directory, 'owned.json')
}

const REQUEST: OwnedThreadRequest = {
  pluginId: 'oratorio',
  key: 'conductor',
  space: 'oratorio',
  title: 'Oratorio',
  config: { developerInstructions: 'Coordinate.', approvalPolicy: 'autoApprove' }
}

function appServer() {
  const threads = new Map<string, { status: string; configuration: Record<string, unknown> }>()
  let next = 0
  const request = vi.fn(async (method: string, params?: unknown): Promise<unknown> => {
    const value = params as Record<string, any>
    switch (method) {
      case 'thread/start': {
        const id = `thread-${++next}`
        threads.set(id, { status: 'active', configuration: { model: 'default', ...value.config } })
        return { thread: { id } }
      }
      case 'thread/read': {
        const thread = threads.get(value.threadId)
        if (!thread) throw new JsonRpcError(-32010, 'Thread not found', { code: 'ThreadNotFound' })
        return { thread: { id: value.threadId, ...thread } }
      }
      case 'thread/config/update':
        threads.get(value.threadId)!.configuration = value.config
        return {}
      default:
        throw new Error(`Unexpected request: ${method}`)
    }
  })
  const connection: OwnedThreadConnection = {
    workspacePath: '/chats',
    request: request as OwnedThreadConnection['request'],
    createChatFolder: async () => '/chats/folders/oratorio'
  }
  return { connection, request, threads }
}

describe('DesktopOwnedThreads', () => {
  it('creates the thread once in its own chat folder and returns it again after a restart', async () => {
    const path = statePath()
    const server = appServer()
    const first = await new DesktopOwnedThreads(path).ensure(REQUEST, server.connection)

    const start = server.request.mock.calls.find(([method]) => method === 'thread/start')?.[1] as Record<string, any>
    expect(start.cwd).toBe('/chats/folders/oratorio')
    expect(start.config).toEqual(REQUEST.config)

    const reopened = new DesktopOwnedThreads(path)
    expect(reopened.list()).toEqual([expect.objectContaining({ pluginId: 'oratorio', key: 'conductor', space: 'oratorio', threadId: first.threadId })])
    await expect(reopened.ensure(REQUEST, server.connection)).resolves.toMatchObject({ threadId: first.threadId })
    expect(server.request.mock.calls.filter(([method]) => method === 'thread/start')).toHaveLength(1)
  })

  const all = { ...REQUEST, pluginId: 'conductor', space: 'conductor', title: 'Conductor' }
  const workerModel = {
    providerId: 'worker',
    preference: { model: 'general', reasoning: { enabled: false, effort: 'medium', output: 'full' }, speed: 'standard' }
  } as const
  const conductorModel = {
    providerId: 'space',
    preference: { model: 'review', reasoning: { enabled: true, effort: 'high', output: 'summary' }, speed: 'fast' }
  } as const
  const scope = { name: 'Launch', projectIds: ['p-web'], conductorModel }
  const space = { ...all, key: 'space:a', title: scope.name, scope }

  it('keeps All projects settings independent of a named space across reopen and deletion', async () => {
    const path = statePath()
    const server = appServer()
    const owned = new DesktopOwnedThreads(path)
    const saved = { name: all.title, projectIds: [], instructions: 'Coordinate.', conductorModel, workerModel }
    const first = await owned.ensure({
      ...all,
      scope: { ...saved, name: 'Renamed', projectIds: ['p-web'], appearance: { color: 'blue', marker: { kind: 'icon', icon: 'book' } } }
    }, server.connection)
    expect(first.scope).toEqual(saved)
    expect(server.threads.get(first.threadId)?.configuration).toEqual({ ...all.config, providerId: 'space', ...conductorModel.preference })
    const named = await owned.ensure({ ...space, scope: { name: space.title, projectIds: ['p-web'] } }, server.connection)
    expect(server.request).toHaveBeenLastCalledWith('thread/start', expect.objectContaining({ config: space.config }))

    const thread = server.threads.get(first.threadId)!
    thread.configuration.model = 'composer'
    const reopened = new DesktopOwnedThreads(path)
    await expect(reopened.ensure(all, server.connection)).resolves.toEqual(first)
    expect(thread.configuration.model).toBe('composer')
    reopened.removeByThreadId(first.threadId)
    const fresh = await reopened.ensure(all, server.connection)
    expect(fresh.scope).toEqual({ name: all.title, projectIds: [] })
    expect(server.request).toHaveBeenLastCalledWith('thread/start', expect.objectContaining({ config: all.config }))
    expect(new DesktopOwnedThreads(path).findByThreadId(named.threadId)).toEqual(named)
  })

  it('keeps composer edits across metadata and worker changes but recreates with the saved space model', async () => {
    const path = statePath()
    const server = appServer()
    const first = await new DesktopOwnedThreads(path).ensure(space, server.connection)
    const config = { ...REQUEST.config, providerId: 'space', ...conductorModel.preference }
    const thread = server.threads.get(first.threadId)!
    expect(thread.configuration).toEqual(config)
    thread.configuration.model = 'composer'

    const reopened = new DesktopOwnedThreads(path)
    const edited = { ...space, scope: { ...scope, instructions: 'Ship.', workerModel } }
    await reopened.ensure(edited, server.connection)
    expect(thread.configuration.model).toBe('composer')
    expect(new DesktopOwnedThreads(path).list()[0].scope).toEqual(edited.scope)

    server.threads.delete(first.threadId)
    const replacement = await reopened.ensure(edited, server.connection)
    expect(server.threads.get(replacement.threadId)?.configuration).toEqual(config)
  })

  it.each([all, space])('replaces composer choices on both model mode changes for $key', async (request) => {
    const owned = new DesktopOwnedThreads(null)
    const server = appServer()
    const inherit = { ...request, scope: { name: request.title, projectIds: [], workerModel } }
    const first = await owned.ensure(inherit, server.connection)
    const thread = server.threads.get(first.threadId)!
    thread.configuration.model = 'composer'
    thread.configuration.approvalPolicy = 'prompt'
    const other = { ...REQUEST.config, approvalPolicy: 'prompt' }

    await owned.ensure({ ...request, scope: { ...inherit.scope, conductorModel } }, server.connection)
    expect(thread.configuration).toEqual({ ...other, providerId: 'space', ...conductorModel.preference })
    thread.configuration.model = 'composer'
    const reset = await owned.ensure(inherit, server.connection)
    expect(reset.scope).toEqual(inherit.scope)
    expect(thread.configuration).toEqual(other)
  })

  it('joins concurrent calls for the same key into one thread', async () => {
    const server = appServer()
    const owned = new DesktopOwnedThreads(null)
    const [left, right] = await Promise.all([owned.ensure(REQUEST, server.connection), owned.ensure(REQUEST, server.connection)])
    expect(left.threadId).toBe(right.threadId)
    expect(server.threads.size).toBe(1)
  })

  it('creates a new thread when the recorded one was deleted', async () => {
    const server = appServer()
    const owned = new DesktopOwnedThreads(null)
    const first = await owned.ensure(REQUEST, server.connection)
    server.threads.delete(first.threadId)
    const second = await owned.ensure(REQUEST, server.connection)
    expect(second.threadId).not.toBe(first.threadId)
    expect(owned.list()).toEqual([expect.objectContaining({ threadId: second.threadId })])
  })

  it('updates the existing thread when the plugin changes its configuration, keeping other settings', async () => {
    const server = appServer()
    const owned = new DesktopOwnedThreads(null)
    const first = await owned.ensure(REQUEST, server.connection)
    await owned.ensure({ ...REQUEST, config: { ...REQUEST.config, developerInstructions: 'Coordinate better.' } }, server.connection)

    const configuration = server.threads.get(first.threadId)!.configuration
    expect(configuration.model).toBe('default')
    expect(configuration.developerInstructions).toContain('Coordinate better.')
    expect(server.threads.size).toBe(1)
  })

  it('persists paused state and removes owned records by thread id', async () => {
    const path = statePath()
    const server = appServer()
    const owned = new DesktopOwnedThreads(path)
    const created = await owned.ensure(REQUEST, server.connection)
    expect(owned.isPaused(created.threadId)).toBe(false)

    expect(owned.setHold(created.threadId, { paused: true }, ['task'])).toMatchObject({ threadId: created.threadId, paused: true })
    expect(owned.isPaused(created.threadId)).toBe(true)

    const reopened = new DesktopOwnedThreads(path)
    expect(reopened.isPaused(created.threadId)).toBe(true)
    expect(reopened.findByThreadId(created.threadId)?.heldTaskIds).toEqual(['task'])
    expect(reopened.setHold(created.threadId, { paused: false }, [])?.heldTaskIds).toBeUndefined()
    expect(reopened.isPaused(created.threadId)).toBe(false)

    expect(reopened.removeByThreadId(created.threadId)).toMatchObject({ threadId: created.threadId })
    expect(new DesktopOwnedThreads(path).list()).toEqual([])
  })

  it('never replaces an archived space with a new thread', async () => {
    const server = appServer()
    const owned = new DesktopOwnedThreads(null)
    const created = await owned.ensure(space, server.connection)
    owned.setHold(created.threadId, { archived: true }, [])
    server.threads.delete(created.threadId)
    await expect(owned.ensure(space, server.connection)).resolves.toMatchObject({ threadId: created.threadId, archived: true })
  })

  it('keeps the last recorded check-in across restarts and later ensure calls', async () => {
    const path = statePath()
    const server = appServer()
    const owned = new DesktopOwnedThreads(path)
    const created = await owned.ensure(REQUEST, server.connection)
    expect(created.lastCheckIn).toBeUndefined()

    const recorded = owned.recordCheckIn(created.threadId, 'seen')
    expect(recorded?.lastCheckIn).toMatchObject({ fingerprint: 'seen' })

    const reopened = new DesktopOwnedThreads(path)
    expect((await reopened.ensure(REQUEST, server.connection)).lastCheckIn).toEqual(recorded?.lastCheckIn)
  })
})

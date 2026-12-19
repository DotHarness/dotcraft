import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConductorScope, OwnedThreadRecord } from '../../shared/ownedThreads'
import {
  DESKTOP_THREAD_TOOL_NAMESPACE,
  sendDesktopAppServerRequest,
  type AppServerRequestClient
} from '../desktopRuntimeThreadTools'
import {
  DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY,
  setConductorSpaceSource,
  updateSpaceTool
} from '../threadTasks/conductorSpaces'
import type { ThreadProjectHost } from '../threadTasks/threadProjects'

function record(threadId: string, key: string, scope?: ConductorScope): OwnedThreadRecord {
  return { pluginId: 'conductor', key, space: 'conductor', title: scope?.name ?? 'Conductor', threadId, workspacePath: '/chats', fingerprint: '', ...(scope ? { scope } : {}) }
}

function install(records: OwnedThreadRecord[]): Map<string, OwnedThreadRecord> {
  const byThread = new Map(records.map((entry) => [entry.threadId, entry]))
  setConductorSpaceSource({
    findByThreadId: (threadId) => byThread.get(threadId),
    updateScope: (threadId, scope) => {
      const current = byThread.get(threadId)
      if (!current) return null
      const next = { ...current, scope, title: scope.name }
      byThread.set(threadId, next)
      return next
    }
  })
  return byThread
}

const projects: ThreadProjectHost = {
  list: async () => [
    { id: 'p-web', name: 'Web', path: '/web', running: true },
    { id: 'p-api', name: 'API', path: '/api', running: false }
  ],
  connect: async () => { throw new Error('not used') }
}

afterEach(() => setConductorSpaceSource(null))

describe('UpdateSpace', () => {
  it('works only in a space conductor', async () => {
    install([record('all', 'conductor')])
    const result = await updateSpaceTool(projects, { name: 'Launch' }, 'all')
    expect(result).toMatchObject({ success: false, errorCode: 'TargetUnsupported' })
  })

  it('rejects project ids that do not exist or are not in the space', async () => {
    install([record('s1', 'space:a', { name: 'Launch', projectIds: ['p-web'] })])
    expect(await updateSpaceTool(projects, { addProjects: ['p-missing'] }, 's1'))
      .toMatchObject({ success: false, errorCode: 'ProjectNotFound' })
    expect(await updateSpaceTool(projects, { removeProjects: ['p-api'] }, 's1'))
      .toMatchObject({ success: false, errorCode: 'ProjectNotInSpace' })
  })

  it('applies a combined change to the stored space and reports what changed', async () => {
    const records = install([record('s1', 'space:a', { name: 'Launch', projectIds: ['p-web'], instructions: 'Old' })])
    const result = await updateSpaceTool(projects, { name: 'Site launch', addProjects: ['p-api'], removeProjects: ['p-web'], instructions: '' }, 's1')
    expect(result.success).toBe(true)
    expect(records.get('s1')).toMatchObject({ title: 'Site launch', scope: { name: 'Site launch', projectIds: ['p-api'] } })
    expect(records.get('s1')?.scope?.instructions).toBeUndefined()
    expect(result.structuredContent).toMatchObject({
      changes: {
        name: 'Site launch',
        instructions: true,
        addedProjects: [{ id: 'p-api', name: 'API' }],
        removedProjects: [{ id: 'p-web', name: 'Web' }]
      }
    })
  })

  it('reports no change when the space already holds what was asked', async () => {
    install([record('s1', 'space:a', { name: 'Launch', projectIds: ['p-web'] })])
    const result = await updateSpaceTool(projects, { name: 'Launch', addProjects: ['p-web'] }, 's1')
    expect(result.structuredContent).toMatchObject({ changes: {} })
  })

  it('is offered with the space context only to a space conductor', async () => {
    install([
      record('all', 'conductor'),
      record('s1', 'space:a', { name: 'Launch', projectIds: ['p-web'], instructions: 'Ship by Friday.' })
    ])
    const client: AppServerRequestClient = { sendRequest: vi.fn(async () => ({ turn: { id: 'turn' } })) as unknown as AppServerRequestClient['sendRequest'] }
    for (const threadId of ['all', 's1']) {
      await sendDesktopAppServerRequest(client, 'turn/start', { threadId, input: [] }, undefined, { supportsDynamicToolRebind: true })
    }
    type Sent = {
      threadId: string
      additionalContext?: Record<string, { value: string }>
      dynamicTools?: Array<{ name: string; tools: Array<{ name: string }> }>
    }
    const sent = vi.mocked(client.sendRequest).mock.calls.map(([, params]) => params as Sent)
    const turnOf = (threadId: string): Sent => sent.find((params) => params.threadId === threadId)!
    const offers = (params: Sent) => params.dynamicTools
      ?.find((tool) => tool.name === DESKTOP_THREAD_TOOL_NAMESPACE)?.tools.some((tool) => tool.name === 'UpdateSpace')
    const all = turnOf('all')
    const space = turnOf('s1')
    expect(offers(all)).toBe(false)
    expect(all.additionalContext?.[DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]).toBeUndefined()
    expect(offers(space)).toBe(true)
    expect(space.additionalContext?.[DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]?.value).toContain('Ship by Friday.')
  })
})

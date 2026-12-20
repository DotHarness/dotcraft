import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConductorScope, OwnedThreadRecord } from '../../shared/ownedThreads'
import {
  DESKTOP_THREAD_TOOL_NAMESPACE,
  sendDesktopAppServerRequest,
  type AppServerRequestClient
} from '../desktopRuntimeThreadTools'
import {
  addProjectToSpace,
  DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY,
  setConductorSpaceSource,
  updateSpaceTool
} from '../threadTasks/conductorSpaces'
import type { ThreadProjectHost } from '../threadTasks/threadProjects'
import { createHarness, PARENT, structured, WORKSPACE } from './threadTaskTestHelpers'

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

describe('space worker models', () => {
  const workerModel = {
    providerId: 'worker-provider',
    preference: { model: 'worker', reasoning: { enabled: true, effort: 'high', output: 'summary' }, speed: 'fast' }
  } as const
  const defaults = { model: 'suggested', reasoningEffort: 'low' } as const
  const scope = { name: 'Launch', projectIds: [] }

  it.each(['conductor', 'space:a'])('uses the worker selection of %s instead of tool defaults for a worktree start', async (key) => {
    install([record(PARENT, key, { ...scope, workerModel })])
    const harness = createHarness()
    await harness.call({ initiation: 'userAsked', title: 'Checks', prompt: 'Check', worktree: true, ...defaults })
    expect(harness.calls().find(([method]) => method === 'worktree/createAndStart')?.[1]).toMatchObject({
      config: { providerId: workerModel.providerId, ...workerModel.preference }
    })
  })

  it('resolves the worker when a suggestion starts and respects a model picked for that start', async () => {
    const records = install([record(PARENT, 'space:a', scope)])
    const harness = createHarness()
    const connection = { workspacePath: WORKSPACE, request: harness.client.sendRequest }
    const propose = (title: string) => harness.tasks.propose({
      threadId: PARENT, workspacePath: WORKSPACE, title, prompt: title, defaults
    }).task.id
    const first = propose('Checks')
    const second = propose('Review')
    records.set(PARENT, record(PARENT, 'space:a', { ...scope, workerModel }))

    await harness.tasks.startProposals(connection, PARENT, [first], { approvalPolicy: 'prompt' })
    await harness.tasks.startProposals(connection, PARENT, [second], {
      providerId: 'picked-provider', model: 'picked', reasoningEffort: 'off'
    })
    const starts = harness.calls().filter(([method]) => method === 'thread/start').map(([, params]) => params)
    expect(starts).toMatchObject([
      { config: { providerId: workerModel.providerId, ...workerModel.preference, approvalPolicy: 'prompt' } },
      { config: { providerId: 'picked-provider', model: 'picked', reasoning: { enabled: false, output: 'full' } } }
    ])
    expect(starts[1]).not.toHaveProperty('config.speed')
  })

  it('leaves ordinary chat defaults intact when only the conductor has an override', async () => {
    install([record(PARENT, 'space:a', { ...scope, conductorModel: workerModel })])
    const harness = createHarness()
    await harness.call({ initiation: 'userAsked', title: 'Checks', prompt: 'Check', ...defaults })
    const start = harness.calls().find(([method]) => method === 'thread/start')?.[1]
    expect(start).toMatchObject({ config: { model: 'suggested', reasoning: { effort: 'low' } } })
    expect(start).not.toHaveProperty('config.providerId')
  })
})

describe('suggested chats of a conductor', () => {
  it('can be proposed in its opening Turn but not in one from the phone', async () => {
    install([record(PARENT, 'space:a', { name: 'Launch', projectIds: [] })])
    const harness = createHarness()
    const proposal = { initiation: 'ownInitiative', title: 'Finish checks', description: 'They never ran.', prompt: 'Run the checks' }

    harness.composerTurn('phone', { originChannel: 'dotcraft-mobile' })
    expect(structured(await harness.call(proposal, 'phone')).task).toBeUndefined()

    harness.composerTurn('opening', { triggerKind: 'kickoff' })
    expect(structured(await harness.call(proposal, 'opening')).task).toMatchObject({ description: 'They never ran.', state: 'pending' })

    install([])
    expect(structured(await harness.call(proposal, 'opening')).task).toBeUndefined()
  })

  it('add their project to the space once started, and can be started again after a failed first Turn', async () => {
    const records = install([record(PARENT, 'space:a', { name: 'Launch', projectIds: ['p-api'] })])
    let fail = true
    const harness = createHarness({
      handler: (method) => {
        if (method === 'turn/start' && fail) throw new Error('offline')
        return undefined
      }
    })
    const request = harness.client.sendRequest
    const connection = {
      workspacePath: WORKSPACE,
      request,
      projects: { ...projects, connect: async (project: { id: string; name: string; path: string }) => ({ workspacePath: project.path, request, project: { ...project, running: true } }) }
    }
    const { task } = harness.tasks.propose({
      threadId: PARENT, workspacePath: WORKSPACE, targetProjectId: 'p-web', targetWorkspacePath: '/web', title: 'Finish checks', prompt: 'Run the checks', defaults: {}
    })

    expect(await harness.tasks.startProposals(connection, PARENT, [task.id])).toMatchObject([{ ok: false }])
    expect(records.get(PARENT)?.scope?.projectIds).toEqual(['p-api'])

    fail = false
    expect(await harness.tasks.startProposals(connection, PARENT, [task.id])).toMatchObject([{ ok: true, childThreadId: 'thread-child-1' }])
    expect(harness.calls().filter(([method]) => method === 'thread/start')).toHaveLength(1)
    expect(records.get(PARENT)?.scope?.projectIds).toEqual(['p-api', 'p-web'])
  })
})

describe('UpdateSpace', () => {
  it('does not change All projects through the tool or when starting a suggested chat', async () => {
    const all = record('all', 'conductor', { name: 'Conductor', projectIds: [] })
    const records = install([all])
    const result = await updateSpaceTool(projects, { name: 'Launch' }, 'all')
    expect(result).toMatchObject({ success: false, errorCode: 'TargetUnsupported' })
    addProjectToSpace('all', 'p-web')
    expect(records.get('all')).toEqual(all)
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

  it('sends only instructions for All projects and offers the tool only to a named space', async () => {
    const records = install([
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
    records.set('all', record('all', 'conductor', { name: 'Conductor', projectIds: [], instructions: 'Ask for review.' }))
    await sendDesktopAppServerRequest(client, 'turn/start', { threadId: 'all', input: [] }, undefined, { supportsDynamicToolRebind: true })
    const sent = vi.mocked(client.sendRequest).mock.calls
      .filter(([method]) => method === 'thread/resume')
      .map(([, params]) => params as Sent)
    const turnOf = (threadId: string): Sent => sent.find((params) => params.threadId === threadId)!
    const offers = (params: Sent) => params.dynamicTools
      ?.find((tool) => tool.name === DESKTOP_THREAD_TOOL_NAMESPACE)?.tools.some((tool) => tool.name === 'UpdateSpace')
    const all = turnOf('all')
    const space = turnOf('s1')
    expect(offers(all)).toBe(false)
    expect(all.additionalContext?.[DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]).toBeUndefined()
    const edited = sent.findLast((params) => params.threadId === 'all')!
    expect(edited).not.toHaveProperty('dynamicTools')
    const context = edited.additionalContext?.[DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]?.value
    expect(context).toContain('Ask for review.')
    expect(context).not.toContain('UpdateSpace')
    expect(context).not.toContain('Conductor')
    expect(offers(space)).toBe(true)
    expect(space.additionalContext?.[DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]?.value).toContain('Ship by Friday.')

    records.set('s1', record('s1', 'conductor', records.get('s1')!.scope))
    await sendDesktopAppServerRequest(client, 'turn/start', { threadId: 's1', input: [] }, undefined, { supportsDynamicToolRebind: true })
    const updated = vi.mocked(client.sendRequest).mock.calls.findLast(([method]) => method === 'thread/resume')![1] as Sent
    expect(updated.threadId).toBe('s1')
    expect(offers(updated)).toBe(false)
  })
})

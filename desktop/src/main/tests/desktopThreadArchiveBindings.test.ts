import { describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_CONVERSATION_TOOL_NAMESPACE,
  handleDesktopRuntimeThreadToolCall,
  hasDesktopThreadTools,
  observeDesktopThreadToolNotification,
  sendDesktopAppServerRequest,
  threadTaskConnection,
  type AppServerRequestClient
} from '../desktopRuntimeThreadTools'
import { DesktopThreadTasks } from '../threadTasks/threadTaskService'
import { ThreadTaskStore } from '../threadTasks/threadTaskStore'

const THREAD = 'archived-thread'
const OTHER = 'unaffected-thread'
const WORKSPACE = 'fixture-workspace'
const TURN = 'restored-turn'
const options = { supportsDynamicToolRebind: true, ownerId: 7 }

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

describe('Desktop tool bindings across archive and restore', () => {
  it.each(['undo', 'settings', 'external'] as const)('rebinds before the first turn after %s restore and delivers a CreateThread card', async flow => {
    const startResume = deferred()
    const completeResume = deferred()
    const notifyOffer = vi.fn()
    const tasks = new DesktopThreadTasks({ store: new ThreadTaskStore(null), getNewTaskPrompt: () => 'ask', notifyOffer })
    const handlerOptions = { ...options, tasks }
    const liveBindings = new Set<string>()
    let toolResult: ReturnType<typeof handleDesktopRuntimeThreadToolCall> | undefined
    let nextId = THREAD

    const sendRequest = vi.fn(async (method: string, params?: { threadId?: string; dynamicTools?: unknown[] }) => {
      const id = params?.threadId ?? nextId
      switch (method) {
        case 'thread/start':
          if (params?.dynamicTools) liveBindings.add(id)
          return { thread: { id } }
        case 'thread/archive':
          liveBindings.delete(id)
          return {}
        case 'thread/unarchive':
          return {}
        case 'thread/resume':
          if (params?.dynamicTools) {
            expect(id).toBe(THREAD)
            expect(params.dynamicTools).toEqual(expect.arrayContaining([expect.objectContaining({
              name: DESKTOP_CONVERSATION_TOOL_NAMESPACE,
              tools: expect.arrayContaining([expect.objectContaining({ name: 'CreateThread' })])
            })]))
            startResume.resolve()
            await completeResume.promise
            liveBindings.add(id)
          }
          return { thread: { id } }
        case 'turn/start':
          expect(liveBindings.has(id)).toBe(true)
          if (id === THREAD && !toolResult) {
            tasks.handleNotification('turn/started', {
              turn: { id: TURN, threadId: id, originChannel: 'dotcraft-desktop', items: [{ type: 'userMessage' }] }
            })
            toolResult = handleDesktopRuntimeThreadToolCall(client, {
              namespace: DESKTOP_CONVERSATION_TOOL_NAMESPACE,
              tool: 'CreateThread',
              threadId: id,
              turnId: TURN,
              callId: 'offer-call',
              arguments: { initiation: 'offer', title: 'Investigate separately' }
            }, WORKSPACE, handlerOptions)
          }
          return { turn: { id: TURN } }
        default:
          throw new Error(`Unexpected method: ${method}`)
      }
    })
    const client = { sendRequest } as unknown as AppServerRequestClient
    const request = (method: string, threadId?: string) =>
      sendDesktopAppServerRequest(client, method, threadId ? { threadId } : {}, undefined, options)

    await request('thread/start')
    nextId = OTHER
    await request('thread/start')
    if (flow === 'undo') {
      await request('thread/archive', THREAD)
      expect(hasDesktopThreadTools(client, THREAD, {})).toBe(false)
    } else {
      await sendRequest('thread/archive', { threadId: THREAD })
      if (flow === 'external') observeDesktopThreadToolNotification(client, 'thread/archived', { threadId: THREAD })
      expect(hasDesktopThreadTools(client, THREAD, {})).toBe(flow === 'settings')
    }

    if (flow === 'external') {
      observeDesktopThreadToolNotification(client, 'thread/unarchived', { threadId: THREAD })
    } else {
      await request('thread/unarchive', THREAD)
    }
    expect(hasDesktopThreadTools(client, THREAD, {})).toBe(false)
    expect(hasDesktopThreadTools(client, OTHER, {})).toBe(true)
    if (flow !== 'undo') await request('thread/resume', THREAD)
    sendRequest.mockClear()

    const starting = request('turn/start', THREAD)
    await Promise.race([startResume.promise, starting])
    expect(sendRequest.mock.calls.map(([method]) => method)).toEqual(['thread/resume'])
    expect(notifyOffer).not.toHaveBeenCalled()
    completeResume.resolve()
    await starting

    await vi.waitFor(() => expect(notifyOffer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      kind: 'offer',
      state: 'pending',
      threadId: THREAD,
      turnId: TURN,
      toolCallId: 'offer-call'
    }), options.ownerId))
    const [card] = tasks.snapshot(THREAD).tasks
    await expect(tasks.answerOffer(threadTaskConnection(client, WORKSPACE, options), THREAD, card.id, { choice: 'here' }))
      .resolves.toEqual({ ok: true })
    await expect(toolResult).resolves.toMatchObject({ success: true })

    await request('turn/start', OTHER)
    await request('turn/start', THREAD)
    expect(sendRequest.mock.calls.map(([method, params]) => [method, params?.threadId])).toEqual([
      ['thread/resume', THREAD],
      ['turn/start', THREAD],
      ['turn/start', OTHER],
      ['turn/start', THREAD]
    ])
  })

  it('cannot use a resume acknowledgement that arrives after the thread was archived', async () => {
    const startResume = deferred()
    const oldResume = deferred()
    let resumes = 0
    const sendRequest = vi.fn(async (method: string) => {
      if (method === 'thread/resume' && ++resumes === 1) {
        startResume.resolve()
        await oldResume.promise
      }
      return {}
    })
    const client = { sendRequest } as unknown as AppServerRequestClient
    const starting = sendDesktopAppServerRequest(client, 'turn/start', { threadId: THREAD }, undefined, options)
    await startResume.promise
    observeDesktopThreadToolNotification(client, 'thread/archived', { threadId: THREAD })
    await sendDesktopAppServerRequest(client, 'thread/unarchive', { threadId: THREAD }, undefined, options)
    oldResume.resolve()
    await starting

    expect(sendRequest.mock.calls.map(([method]) => method)).toEqual([
      'thread/resume', 'thread/unarchive', 'thread/resume', 'turn/start'
    ])
  })
})

// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConnectionStore } from '../stores/connectionStore'
import { useModelCatalogStore } from '../stores/modelCatalogStore'
import { useThreadStore } from '../stores/threadStore'
import { useComposerModelControls, type ComposerModelControls } from '../components/conversation/useComposerModelControls'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace, testWorkspaceScope } from './workspaceResourceFixtures'
import type { Thread, ThreadConfigurationWire } from '../types/thread'
import { useToastStore } from '../stores/toastStore'
import { useConversationStore } from '../stores/conversationStore'
import { SELECTION_COMMIT_DELAY_MS } from '../hooks/useCoalescedCommit'

const listModels = vi.fn()
const sendRequest = vi.fn()

let controls: ComposerModelControls | null = null

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function navigateToOtherThread(): void {
  useThreadStore.setState({
    activeThreadId: 'thread-2',
    activeThread: { ...threadWith({ providerId: 'other', model: 'other-model' }), id: 'thread-2' }
  })
}

const changes = [
  { name: 'model', apply: (current: ComposerModelControls) => current.onModelChange('next-model') },
  { name: 'provider', apply: (current: ComposerModelControls) => current.onProviderChange('anthropic') },
  { name: 'reasoning', apply: async (current: ComposerModelControls) => {
    current.onReasoningChange('high')
    await new Promise((resolve) => setTimeout(resolve, SELECTION_COMMIT_DELAY_MS))
  } },
  { name: 'speed', apply: (current: ComposerModelControls) => current.onSpeedChange('fast') }
]

function Probe(): JSX.Element {
  const activeThread = useThreadStore((s) => s.activeThread)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  controls = useComposerModelControls({ activeThread, activeThreadId })
  return <div>{controls.modelName}</div>
}

function threadWith(configuration: ThreadConfigurationWire): Thread {
  return {
    id: 'thread-1',
    turns: [],
    queuedInputs: [],
    workspacePath: 'C:\\ws',
    configuration
  } as unknown as Thread
}

/** Mirrors the metadata refresh poll, which re-reads the thread and hands over fresh wire objects. */
async function deliverThreadSnapshot(configuration: ThreadConfigurationWire): Promise<void> {
  await act(async () => {
    const active = useThreadStore.getState().activeThread
    useThreadStore.getState().setActiveThread(
      JSON.parse(JSON.stringify({ ...active, configuration })) as Thread
    )
    await Promise.resolve()
  })
}

describe('useComposerModelControls catalog loading', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useToastStore.setState({ toasts: [] })
    useThreadStore.setState({
      activeThreadId: 'thread-1',
      activeThread: threadWith({ providerId: 'openai', model: 'gpt-5.4' })
    })
    useConnectionStore.setState({
      status: 'connected',
      capabilities: { modelCatalogManagement: true, workspaceConfigManagement: true, providerManagement: true }
    })
    // A failing catalog makes every reload observable; a successful one is cached in the renderer.
    listModels.mockResolvedValue({
      success: false,
      providerId: 'openai',
      errorCode: 'EndpointNotSupported',
      errorMessage: 'Endpoint does not support model listing.'
    })
    sendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/read') return { thread: { configuration: { providerId: 'openai', model: 'gpt-5.4' } } }
      if (method === 'provider/list') return { providers: [] }
      if (method === 'config/read') return { config: { ProviderId: 'openai', ProviderPreferences: {} }, origins: {} }
      return {}
    })
    installDesktopApiMock({
      appServer: { listModels, sendRequest, onNotification: () => () => undefined },
      settings: { get: async () => null, set: async () => undefined }
    })
    activateTestWorkspace()
  })

  it('captures a just-selected model only after its configuration update completes', async () => {
    listModels.mockImplementation(async (providerId) => ({ success: true, providerId, models: [{ id: 'next-model' }] }))
    const pending = deferred<unknown>()
    const original = sendRequest.getMockImplementation()!
    sendRequest.mockImplementation((method: string, ...args: unknown[]) => method === 'thread/config/update' ? pending.promise : original(method, ...args))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))
    let capture!: ReturnType<ComposerModelControls['captureTurnSettings']>
    act(() => {
      controls!.onModelChange('next-model')
      capture = controls!.captureTurnSettings()
    })
    await waitFor(() => expect(sendRequest.mock.calls.some(([method]) => method === 'thread/config/update')).toBe(true))
    await act(async () => {
      pending.resolve({})
      await expect(capture).resolves.toMatchObject({ providerId: 'openai', model: 'next-model' })
    })
  })

  it('takes the new model context usage after a model switch', async () => {
    listModels.mockImplementation(async (providerId) => ({ success: true, providerId, models: [{ id: 'next-model' }] }))
    const usage = { tokens: 1_000, contextWindow: 180_000, autoCompactThreshold: 167_000, warningThreshold: 147_000, errorThreshold: 157_000, percentLeft: 0.99, autoContextWindow: 180_000 }
    const original = sendRequest.getMockImplementation()!
    let switched = false
    sendRequest.mockImplementation(async (method: string, ...args: unknown[]) => {
      if (method === 'thread/config/update') switched = true
      if (method === 'thread/read' && switched) return { thread: { configuration: { providerId: 'openai', model: 'next-model' }, contextUsage: usage } }
      return original(method, ...args)
    })
    useConversationStore.getState().setContextUsage({ ...usage, contextWindow: 400_000, autoContextWindow: 400_000 })
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))

    await act(async () => controls!.onModelChange('next-model'))

    await waitFor(() => expect(useConversationStore.getState().contextUsage?.autoContextWindow).toBe(180_000))
  })

  it('refuses to capture the previous selection after a failed update', async () => {
    const original = sendRequest.getMockImplementation()!
    sendRequest.mockImplementation((method: string, ...args: unknown[]) => method === 'thread/config/update' ? Promise.reject(new Error('update rejected')) : original(method, ...args))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))
    await act(async () => controls!.onModelChange('next-model'))
    await expect(controls!.captureTurnSettings()).rejects.toMatchObject({ name: 'AbortError' })
    expect(useThreadStore.getState().activeThread?.configuration?.model).toBe('gpt-5.4')
  })

  it('does not reload the catalog for an unchanged thread snapshot', async () => {
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(listModels).toHaveBeenCalled())
    const reasoning = { enabled: true, effort: 'high', output: 'full' }

    await deliverThreadSnapshot({ providerId: 'openai', model: 'gpt-5.4', reasoning })
    const afterFirstSnapshot = listModels.mock.calls.length

    await deliverThreadSnapshot({ providerId: 'openai', model: 'gpt-5.4', reasoning })
    await deliverThreadSnapshot({ providerId: 'openai', model: 'gpt-5.4', reasoning })

    expect(listModels.mock.calls.length).toBe(afterFirstSnapshot)
  })

  it.each(changes)('applies $name changes without a success toast', async ({ apply }) => {
    listModels.mockImplementation(async (providerId) => ({
      success: true, providerId, models: [{ id: 'next-model' }]
    }))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))

    await act(async () => apply(controls!))

    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/config/update')).toBe(true)
    expect(controls?.modelDisabled).toBe(false)
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it.each(changes)('reports a failed $name change', async ({ apply }) => {
    listModels.mockImplementation(async (providerId) => ({
      success: true, providerId, models: [{ id: 'next-model' }]
    }))
    const original = sendRequest.getMockImplementation()!
    sendRequest.mockImplementation((method: string, ...args: unknown[]) => {
      if (method === 'thread/config/update') throw new Error('update rejected')
      return original(method, ...args)
    })
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))

    await act(async () => apply(controls!))

    expect(useThreadStore.getState().activeThread?.configuration).toEqual({
      providerId: 'openai', model: 'gpt-5.4'
    })
    expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({ type: 'error' })])
  })

  it.each(changes)(
    'discards $name changes after a workspace reset while thread/read is pending', async ({ apply }) => {
      listModels.mockImplementation(async (providerId) => ({ success: true, providerId, models: [{ id: 'next-model' }] }))
      const pending = deferred<unknown>()
      const original = sendRequest.getMockImplementation()!
      sendRequest.mockImplementation((method: string, ...args: unknown[]) =>
        method === 'thread/read' ? pending.promise : original(method, ...args))
      render(<LocaleProvider><Probe /></LocaleProvider>)
      await waitFor(() => expect(controls?.providerId).toBe('openai'))
      await act(async () => apply(controls!))
      await waitFor(() => expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read')).toBe(true))

      await act(async () => {
        useModelCatalogStore.getState().reset()
        useModelCatalogStore.getState().activate(testWorkspaceScope)
      })
      await act(async () => pending.resolve({ thread: { configuration: { providerId: 'openai', model: 'gpt-5.4' } } }))

      expect(sendRequest.mock.calls.some(([method]) => method === 'thread/config/update')).toBe(false)
      expect(controls?.modelName).toBe('gpt-5.4')
      expect(controls?.reasoningValue).toBe('off')
      expect(controls?.speedValue).toBe('standard')
      expect(controls?.modelDisabled).toBe(false)
      expect(useToastStore.getState().toasts).toEqual([])
    }
  )

  it('does not seed or write a provider preference when its catalog request is invalidated', async () => {
    const pendingCatalog = deferred<unknown>()
    listModels.mockImplementation((providerId: string) => providerId === 'anthropic'
      ? pendingCatalog.promise
      : Promise.resolve({ success: true, providerId, models: [{ id: 'current-model' }] }))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))
    await act(async () => controls!.onProviderChange('anthropic'))
    await waitFor(() => expect(listModels).toHaveBeenCalledWith('anthropic'))
    await act(async () => {
      useModelCatalogStore.getState().reset()
      useModelCatalogStore.getState().activate(testWorkspaceScope)
    })
    await act(async () => pendingCatalog.resolve({ success: true, providerId: 'anthropic', models: [{ id: 'wrong-model' }] }))

    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read' || method === 'thread/config/update')).toBe(false)
    expect(controls?.providerId).toBe('openai')
    expect(controls?.modelName).toBe('gpt-5.4')
  })

  it('ignores queued old-thread changes without blocking actions on the newly selected thread', async () => {
    const oldRead = deferred<unknown>()
    const original = sendRequest.getMockImplementation()!
    sendRequest.mockImplementation((method: string, params: { threadId?: string }, ...args: unknown[]) =>
      method === 'thread/read' && params.threadId === 'thread-1' ? oldRead.promise : original(method, params, ...args))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))
    await act(async () => {
      controls!.onModelChange('old-next-model')
      controls!.onSpeedChange('fast')
    })
    await waitFor(() => expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read')).toBe(true))
    await act(async () => navigateToOtherThread())
    await act(async () => controls!.onModelChange('other-next-model'))
    await waitFor(() => expect(controls?.modelName).toBe('other-next-model'))
    await act(async () => oldRead.resolve({ thread: { configuration: { model: 'gpt-5.4' } } }))

    const writes = sendRequest.mock.calls.filter(([method]) => method === 'thread/config/update')
    expect(writes).toHaveLength(1)
    expect(writes[0][1]).toMatchObject({ threadId: 'thread-2', config: { model: 'other-next-model' } })
    expect(controls?.speedValue).toBe('standard')
  })

  it('does not apply stale state after thread/config/update completes on an old thread', async () => {
    const pendingUpdate = deferred<unknown>()
    const original = sendRequest.getMockImplementation()!
    sendRequest.mockImplementation((method: string, ...args: unknown[]) =>
      method === 'thread/config/update' ? pendingUpdate.promise : original(method, ...args))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))
    await act(async () => controls!.onModelChange('old-next-model'))
    await waitFor(() => expect(sendRequest.mock.calls.some(([method]) => method === 'thread/config/update')).toBe(true))
    await act(async () => navigateToOtherThread())
    await act(async () => pendingUpdate.resolve({}))

    expect(controls?.modelName).toBe('other-model')
    expect(useThreadStore.getState().activeThread?.configuration?.model).toBe('other-model')
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('does not reload an old provider catalog after a stale provider-change failure', async () => {
    const oldRead = deferred<unknown>()
    listModels.mockImplementation(async (providerId) => ({ success: true, providerId, models: [{ id: 'model' }] }))
    const original = sendRequest.getMockImplementation()!
    sendRequest.mockImplementation((method: string, ...args: unknown[]) =>
      method === 'thread/read' ? oldRead.promise : original(method, ...args))
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(controls?.providerId).toBe('openai'))
    await act(async () => controls!.onProviderChange('anthropic'))
    await waitFor(() => expect(sendRequest.mock.calls.some(([method]) => method === 'thread/read')).toBe(true))
    await act(async () => {
      useModelCatalogStore.getState().reset()
      useModelCatalogStore.getState().activate(testWorkspaceScope)
      navigateToOtherThread()
    })
    const catalogCalls = listModels.mock.calls.length
    await act(async () => oldRead.reject(new Error('old connection closed')))

    expect(listModels).toHaveBeenCalledTimes(catalogCalls)
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('reloads the catalog when the thread switches provider', async () => {
    render(<LocaleProvider><Probe /></LocaleProvider>)
    await waitFor(() => expect(listModels).toHaveBeenCalled())
    const before = listModels.mock.calls.length

    await deliverThreadSnapshot({ providerId: 'anthropic', model: 'gpt-5.4' })

    await waitFor(() => expect(listModels.mock.calls.length).toBe(before + 1))
    expect(listModels).toHaveBeenLastCalledWith('anthropic')
  })
})

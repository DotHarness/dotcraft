import { setRendererTestState } from './panelTestState'
import './setupPluginRuntime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { InputComposer } from '../components/conversation/InputComposer'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useModelCatalogStore } from '../stores/modelCatalogStore'
import { useProvidersStore } from '../stores/providersStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import { useThreadStore } from '../stores/threadStore'
import { useToastStore } from '../stores/toastStore'
import { normalizeGitPathKey, useGitStore } from '../stores/gitStore'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useVoiceStore } from '../voice/voiceStore'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'

const settingsGet = vi.fn()
const appServerSendRequest = vi.fn()
const gitListBranches = vi.fn()
const readImageAsDataUrl = vi.fn()

function renderComposer(extraProps: Partial<ComponentProps<typeof InputComposer>> = {}): ReturnType<typeof render> {
  return render(
    <LocaleProvider>
      <InputComposer
        threadId="thread-1"
        workspacePath="C:\\sample\\workspace"
        modelName="gpt-5.4"
        modelOptions={['gpt-5.4', 'gpt-5.4-mini']}
        {...extraProps}
      />
    </LocaleProvider>
  )
}

describe('InputComposer interactions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    settingsGet.mockResolvedValue({ locale: 'en' })
    appServerSendRequest.mockResolvedValue({})
    readImageAsDataUrl.mockResolvedValue({ dataUrl: 'data:image/png;base64,AA==' })
    gitListBranches.mockResolvedValue({
      current: 'main',
      detachedHead: null,
      branches: [{ name: 'main', current: true }]
    })

    installDesktopApiMock({
        settings: { get: settingsGet },
        appServer: { sendRequest: appServerSendRequest, onNotification: () => () => {} },
        git: { listBranches: gitListBranches },
        workspace: { saveImageToTemp: vi.fn(), readImageAsDataUrl, getPathForFile: () => 'C:\\sample\\workspace\\.dockerignore' },
        voice: undefined
      })

    useConversationStore.getState().reset()
    useConnectionStore.getState().reset()
    activateTestWorkspace()
    useSubAgentStore.getState().reset()
    useThreadStore.getState().reset()
    useGitStore.getState().reset()
    useGitStore.setState({
      branchesByPath: {
        [normalizeGitPathKey('C:\\sample\\workspace')]: {
          path: 'C:\\sample\\workspace',
          status: 'available',
          snapshot: {
            current: 'main',
            detachedHead: null,
            branches: [{ name: 'main', current: true }]
          },
          refreshing: false,
          errorMessage: null,
          updatedAt: Date.now(),
          requestId: 1
        }
      }
    })
    useComposerDraftStore.setState({ draftsByThread: {} })
    useVoiceStore.setState({
      initialized: false,
      snapshot: { model: { phase: 'missing', bytesDownloaded: 0, bytesTotal: null }, chatGpt: { signedIn: false, enabled: true }, sessions: [], capacity: 2 },
      recording: null,
      finalizing: null,
      microphonePermission: 'unknown',
      deviceFallback: false,
      localErrors: {}
    })
    useToastStore.setState({ toasts: [] })
    setRendererTestState({
      activeMainView: 'conversation',
      sidebarCollapsed: false,
      sidebarWidth: 240,
      detailPanelVisible: true,
      detailPanelWidth: 400,
       activeDetailTab: { kind: 'system', id: 'changes' },
      selectedChangeKey: null,
      composerPrefill: null,
      pendingWelcomeTurn: null,
      _pendingWelcomeTimer: null
    })
    useThreadStore.setState({
      threadList: [
        {
          id: 'thread-1',
          displayName: 'Layout test',
          status: 'active',
          originChannel: 'dotcraft-desktop',
          createdAt: new Date().toISOString(),
          lastActiveAt: new Date().toISOString()
        }
      ]
    })
  })

  it('requests usage for the composer provider even when the workspace default catalog loads later', async () => {
    const providers = ['anthropicapi', 'deepseek'].map((id) => ({
      id, displayName: id, protocol: 'openai', authMethod: 'apiKey' as const
    }))
    useConnectionStore.setState({
      status: 'connected', capabilities: { providerManagement: true }
    })
    useProvidersStore.setState({ providers, status: 'ready' })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'provider/list') return { providers }
      if (method === 'provider/auth/usage') return { available: true }
      if (method === 'model/list') return { success: true, providerId: 'deepseek', models: [{ id: 'deepseek-v4-pro' }] }
      return {}
    })
    renderComposer({ providerId: 'anthropicapi', modelName: 'claude-opus-5-5' })
    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith(
      'provider/auth/usage', { providerId: 'anthropicapi' }, 30_000
    ))

    await act(async () => {
      await useModelCatalogStore.getState().loadIfNeeded()
    })

    expect(useModelCatalogStore.getState().getCatalog().providerId).toBe('deepseek')
    expect(appServerSendRequest.mock.calls.filter(([method]) => method === 'provider/auth/usage')
      .map(([, params]) => params.providerId)).toEqual(['anthropicapi'])
  })

  it('continues from the newest message after stepping back past the oldest', () => {
    useConversationStore.setState({
      turns: ['oldest', 'newest'].map((text) => ({
        id: text, threadId: 'thread-1', status: 'completed', startedAt: '2026-01-01T00:00:00.000Z',
        items: [{ id: `${text}-item`, type: 'userMessage', status: 'completed', text, createdAt: '2026-01-01T00:00:00.000Z' }]
      }))
    })
    renderComposer()
    const textbox = screen.getByRole('textbox')
    act(() => {
      textbox.focus()
      window.getSelection()?.collapse(textbox, 0)
    })

    const visited = ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown'].map((key) => {
      fireEvent.keyDown(textbox, { key })
      return textbox.textContent
    })
    expect(visited).toEqual(['newest', 'oldest', 'newest', ''])
  })

  it('cancels Steering after the active turn ends through turn/queue/update', async () => {
    useConversationStore.setState({
      activeTurnId: null,
      queuedInputs: [{
        id: 'queued-guidance',
        threadId: 'thread-1',
        displayText: 'pending guidance',
        status: 'guidancePending',
        readyAfterTurnId: 'turn-active',
        createdAt: new Date().toISOString()
      }]
    })
    appServerSendRequest.mockResolvedValueOnce({
      queuedInputs: [{
        id: 'queued-guidance',
        threadId: 'thread-1',
        displayText: 'pending guidance',
        status: 'queued',
        createdAt: new Date().toISOString()
      }]
    })

    renderComposer()
    fireEvent.click(screen.getByRole('button', { name: 'Steering' }))

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('turn/queue/update', {
        threadId: 'thread-1',
        expectedTurnId: 'turn-active',
        queuedInputId: 'queued-guidance',
        status: 'queued'
      })
    })
    expect(useConversationStore.getState().queuedInputs[0]?.status).toBe('queued')
  })

  it('keeps the queue and current composer when removing an edited input fails', async () => {
    useConversationStore.setState({
      queuedInputs: [
        {
          id: 'queued-1',
          threadId: 'thread-1',
          displayText: 'queued replacement',
          status: 'queued',
          createdAt: new Date().toISOString(),
          nativeInputParts: [{ type: 'text', text: 'queued replacement' }]
        }
      ]
    })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'turn/queue/remove') throw new Error('stale queue')
      return {}
    })

    renderComposer()
    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'keep this draft'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Queued message actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit queued message' }))

    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((toast) =>
        toast.message === 'Failed to edit queued message: stale queue'
      )).toBe(true)
    })
    expect(useConversationStore.getState().queuedInputs).toHaveLength(1)
    expect(textbox.textContent).toBe('keep this draft')
  })

  it('rolls back queued message order when reorder fails', async () => {
    useConversationStore.setState({
      queuedInputs: [
        {
          id: 'queued-1',
          threadId: 'thread-1',
          displayText: 'first',
          status: 'queued',
          createdAt: new Date().toISOString()
        },
        {
          id: 'queued-2',
          threadId: 'thread-1',
          displayText: 'second',
          status: 'queued',
          createdAt: new Date().toISOString()
        }
      ]
    })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'turn/queue/reorder') {
        throw new Error('stale queue')
      }
      return {}
    })

    renderComposer()

    const handles = screen.getAllByRole('button', { name: 'Reorder queued message' })
    fireEvent.keyDown(handles[1], { key: 'ArrowUp', code: 'ArrowUp' })

    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((toast) =>
        toast.message === 'Failed to reorder queued messages: stale queue'
      )).toBe(true)
    })
    expect(useConversationStore.getState().queuedInputs.map((item) => item.id)).toEqual(['queued-1', 'queued-2'])
  })

  it('restores the stop control and reports an interruption request failure', async () => {
    appServerSendRequest.mockRejectedValueOnce(new Error('connection lost'))
    useConversationStore.setState({
      turnStatus: 'running',
      activeTurnId: 'turn-123'
    })
    renderComposer()

    fireEvent.click(screen.getByRole('button', { name: 'Stop turn' }))

    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1))
    expect(useConversationStore.getState().interruptingTurnId).toBeNull()
    expect(useToastStore.getState().toasts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        message: 'Failed to stop turn: connection lost',
        type: 'error'
      })
    ]))
  })

  it('preserves an idle draft when turn start races with a regular active turn', async () => {
    appServerSendRequest.mockImplementation((method: string) =>
      method === 'turn/start'
        ? Promise.reject(new Error('Thread already has a running turn'))
        : Promise.resolve({}))
    renderComposer()

    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'keep this racing submission'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(textbox.textContent).toBe('keep this racing submission'))
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/enqueue', expect.anything())
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/steer', expect.anything())
  })
})

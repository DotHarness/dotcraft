import { getRendererTestState, setRendererTestState } from './panelTestState'
import './setupPluginRuntime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConversationWelcome } from '../components/conversation/ConversationWelcome'
import { useConnectionStore } from '../stores/connectionStore'
import { useConfigStore } from '../stores/configStore'
import { normalizeGitPathKey, useGitStore } from '../stores/gitStore'
import { useModelCatalogStore } from '../stores/modelCatalogStore'
import { useProvidersStore } from '../stores/providersStore'
import { useThreadRouteStore } from '../stores/threadRouteStore'
import { useThreadStore } from '../stores/threadStore'
import { useSkillsStore } from '../stores/skillsStore'
import { useToastStore } from '../stores/toastStore'
import { useConversationStore } from '../stores/conversationStore'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useVoiceStore } from '../voice/voiceStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { useWorktreeCreationStore } from '../stores/worktreeCreationStore'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'
import {
  clearDesktopPluginRegistry,
} from '../plugins/desktopPluginRegistry'

const fileReadFile = vi.fn()
const appServerSendRequest = vi.fn()
const readConfig = vi.fn()
let serverConfig: Record<string, unknown> = {}
const searchFiles = vi.fn().mockResolvedValue({ files: [], indexStatus: 'ready' })
const saveImageToTemp = vi.fn()
const readLocalFile = vi.fn()
const statLocalFile = vi.fn()
const getPathForFile = vi.fn((file: File) => file.name === 'notes.txt' ? 'C:\\temp\\notes.txt' : '')
const settingsGet = vi.fn()
const settingsSet = vi.fn()
const shellOpenExternal = vi.fn()
const shellGetProtocolHandlerName = vi.fn()
const gitListBranches = vi.fn()
const gitCheckoutBranch = vi.fn()
const gitCreateAndCheckoutBranch = vi.fn()
const listWorktreeEnvironments = vi.fn()

class ResizeObserverMock {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

Object.defineProperty(window, 'ResizeObserver', {
  configurable: true,
  writable: true,
  value: ResizeObserverMock
})
Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  writable: true,
  value: ResizeObserverMock
})

function renderWelcome({
  remoteWorkspace = false,
  projectKey
}: {
  remoteWorkspace?: boolean
  projectKey?: string
} = {}) {
  return render(
    <LocaleProvider>
      <ConversationWelcome
        workspacePath={'X:\\fixtures\\workspace'}
        projectKey={projectKey}
        remoteWorkspace={remoteWorkspace}
      />
    </LocaleProvider>
  )
}

async function selectResearchProfile(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Open commands' }))
  fireEvent.click(await screen.findByRole('option', { name: /Custom/u }))
  const profile = await screen.findByRole('button', { name: 'Research profile' })
  await act(async () => {
    fireEvent.click(profile)
  })
}

describe('ConversationWelcome composer', () => {
  beforeEach(() => {
    clearDesktopPluginRegistry()
    vi.clearAllMocks()
    delete (window as Window & { __confirmDialog?: unknown }).__confirmDialog

    useConnectionStore.getState().reset()
    useConfigStore.getState().reset()
    useComposerPreferencesStore.setState({ newChatApprovalPolicy: null })
    serverConfig = {
      ProviderId: '',
      ProviderPreferences: {},
      Permissions: { DefaultApprovalPolicy: 'default' }
    }
    useComposerDraftStore.setState({ draftsByThread: {} })
    useVoiceStore.setState({
      initialized: false,
      snapshot: { model: { phase: 'missing', bytesDownloaded: 0, bytesTotal: null }, cloud: { providers: [], selectedId: null }, sessions: [], capacity: 2 },
      recording: null,
      finalizing: null,
      localErrors: {}
    })
    useGitStore.getState().reset()
    useGitStore.setState({
      branchesByPath: {
        [normalizeGitPathKey('X:\\fixtures\\workspace')]: {
          path: 'X:\\fixtures\\workspace',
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
    useThreadStore.getState().reset()
    useWorkspaceProjectsStore.getState().reset()
    useThreadRouteStore.setState({
      supported: false,
      hosts: [],
      routes: {},
      pendingRoute: null,
      deferredRoutes: {},
      connecting: null,
      attempted: new Set<string>(),
      generation: 0
    })
    useConversationStore.getState().reset()
    useConversationStore.setState({ remoteWorkspaceActive: false })
    useModelCatalogStore.getState().reset()
    useProvidersStore.getState().reset()
    useToastStore.setState({ toasts: [] })
    useSkillsStore.setState({
      skills: [],
      loading: false,
      error: null,
      selectedSkillName: null,
      skillContent: null,
      contentLoading: false
    })
    setRendererTestState({
      activeMainView: 'conversation',
      sidebarCollapsed: false,
      sidebarWidth: 240,
      detailPanelVisible: true,
      detailPanelWidth: 400,
      activeDetailTab: 'changes',
      selectedChangeKey: null,
      composerPrefill: null,
      pendingWelcomeTurn: null,
      pendingThreadCreation: null,
      welcomeDraft: null,
      welcomeDraftsByWorkspace: {},
      _pendingWelcomeTimer: null
    })

    useConnectionStore.setState({
      status: 'connected',
      serverInfo: null,
      dashboardUrl: null,
      errorMessage: null,
      errorType: null,
      binarySource: null,
      capabilities: {
        commandManagement: true,
        skillsManagement: true,
        modelCatalogManagement: true,
        workspaceConfigManagement: true
      }
    })

    readLocalFile.mockReset().mockResolvedValue({ dataBase64: 'bm90ZXM=' })
    statLocalFile.mockReset().mockResolvedValue({ sizeBytes: 5 })
    fileReadFile.mockResolvedValue('{}')
    settingsGet.mockResolvedValue({ locale: 'en' })
    shellOpenExternal.mockResolvedValue(undefined)
    shellGetProtocolHandlerName.mockResolvedValue('Workflow App')
    gitListBranches.mockResolvedValue({
      current: 'main',
      detachedHead: null,
      branches: [{ name: 'main', current: true }]
    })
    gitCheckoutBranch.mockResolvedValue(undefined)
    gitCreateAndCheckoutBranch.mockResolvedValue(undefined)
    listWorktreeEnvironments.mockResolvedValue({ environments: [], selectedEnvironmentId: null, unavailable: false })
    getPathForFile.mockImplementation((file: File) => file.name === 'notes.txt' ? 'C:\\temp\\notes.txt' : '')
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'command/list') {
        return {
          commands: []
        }
      }
      if (method === 'skills/list') {
        return {
          skills: [
            {
              name: 'memory',
              description: 'Recall project context',
              source: 'builtin',
              enabled: true,
              path: '/skills/memory/SKILL.md'
            }
          ]
        }
      }
      if (method === 'agent/profiles/list') {
        return { profiles: [{ id: 'research-profile', name: 'Research profile', source: 'workspace', valid: true }] }
      }
      if (method === 'thread/search') return { data: [] }
      if (method === 'thread/start') {
        return {
          thread: {
            id: 'thread-welcome',
            displayName: 'Welcome thread',
            status: 'active',
            originChannel: 'dotcraft-desktop',
            createdAt: '2026-04-16T08:00:00.000Z',
            lastActiveAt: '2026-04-16T08:00:00.000Z'
          }
        }
      }
      if (method === 'command/execute') {
        return { handled: true, expandedPrompt: 'Generate AGENTS.md' }
      }
      return {}
    })

    readConfig.mockImplementation(async () => ({ config: structuredClone(serverConfig), origins: {} }))
    installDesktopApiMock({
        settings: {
          get: settingsGet,
          set: settingsSet
        },
        appServer: {
          sendRequest: (method: string, ...rest: unknown[]) => method === 'config/read'
            ? readConfig()
            : appServerSendRequest(method, ...rest),
          sendRequestRaw: appServerSendRequest,
          onNotification: undefined,
          onNotificationRaw: () => () => {}
        },
        file: {
          readFile: fileReadFile
        },
        projectActions: {
          listWorktreeEnvironments,
          watch: () => () => {}
        },
        git: {
          listBranches: gitListBranches,
          checkoutBranch: gitCheckoutBranch,
          createAndCheckoutBranch: gitCreateAndCheckoutBranch
        },
        workspace: {
          searchFiles,
          saveImageToTemp,
          attachments: { readLocalFile, statLocalFile },
          getPathForFile
        },
        shell: {
          openExternal: shellOpenExternal,
          getProtocolHandlerName: shellGetProtocolHandlerName,
          listOpenTargets: async () => []
        },
        voice: undefined
      })
    activateTestWorkspace()
  })

  afterEach(() => {
    act(() => {
      clearDesktopPluginRegistry()
      getRendererTestState().setPendingWelcomeTurn(null)
    })
  })

  it('keeps the full-access workspace default inherited on the created thread', async () => {
    serverConfig = { ...serverConfig, ...{
      Permissions: {
        DefaultApprovalPolicy: 'autoApprove'
      }
    } }

    renderWelcome()

    const textbox = await screen.findByRole('textbox')
    textbox.textContent = 'Use the configured workspace default'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => {
      expect(getRendererTestState().pendingWelcomeTurn).toMatchObject({
        threadId: 'thread-welcome',
        clientUserMessageId: getRendererTestState().pendingThreadCreation?.requestId,
        text: 'Use the configured workspace default'
      })
    })
    const start = appServerSendRequest.mock.calls.find(([method]) => method === 'thread/start')
    expect((start?.[1] as { config?: Record<string, unknown> })?.config).not.toHaveProperty('approvalPolicy')
  })

  it('records Creator for the thread a Creator welcome message starts', async () => {
    const setCreatorThread = vi.spyOn(window.api.workspace, 'setCreatorThread')
    renderWelcome()
    const textbox = await screen.findByRole('textbox')
    fireEvent.click(screen.getByRole('button', { name: 'Open commands' }))
    fireEvent.click(await screen.findByRole('option', { name: /Creator/u }))
    textbox.textContent = 'Build a status panel plugin'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn).toMatchObject({ threadId: 'thread-welcome' }))
    expect(getRendererTestState().pendingThreadCreation).toMatchObject({ creator: true })
    expect(setCreatorThread).toHaveBeenCalledWith('thread-welcome', true)
  })

  it('retries a failed configuration read from the welcome model control', async () => {
    readConfig.mockRejectedValueOnce(new Error('configuration timeout'))
    renderWelcome()
    const textbox = await screen.findByRole('textbox')
    textbox.textContent = 'Keep this draft while configuration recovers'
    fireEvent.input(textbox)
    await waitFor(() => expect(useConfigStore.getState().status).toBe('error'))

    fireEvent.click(screen.getByRole('button', { name: 'Select model' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(useConfigStore.getState().status).toBe('ready'))
    expect(readConfig).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn?.text)
      .toBe('Keep this draft while configuration recovers'))
  })

  it('reuses configuration and model data when Welcome remounts in the same workspace', async () => {
    serverConfig = {
      ProviderId: 'codex',
      ProviderPreferences: { codex: { model: 'test-model', reasoning: { enabled: true, effort: 'high' }, speed: 'standard' } },
      Permissions: { DefaultApprovalPolicy: 'autoApprove' }
    }
    const request = appServerSendRequest.getMockImplementation()!
    appServerSendRequest.mockImplementation((method: string, ...args: unknown[]) => method === 'model/list'
      ? Promise.resolve({ success: true, providerId: 'codex', models: [{ id: 'test-model' }] })
      : request(method, ...args))
    const first = renderWelcome()
    await waitFor(() => expect(useModelCatalogStore.getState().getCatalog('codex').status).toBe('ready'))
    first.unmount()

    renderWelcome()
    const textbox = await screen.findByRole('textbox')
    textbox.textContent = 'Use inherited defaults after remount'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn?.threadId).toBe('thread-welcome'))
    expect(readConfig).toHaveBeenCalledTimes(1)
    expect(appServerSendRequest.mock.calls.filter(([method]) => method === 'model/list')).toHaveLength(1)
    const start = appServerSendRequest.mock.calls.find(([method]) => method === 'thread/start')
    expect((start?.[1] as { config?: Record<string, unknown> })?.config).not.toHaveProperty('approvalPolicy')
  })

  it('starts a profile-backed chat in the promoted primary without moving the project state identity', async () => {
    useConnectionStore.setState((state) => ({ capabilities: { ...state.capabilities, agentProfileManagement: true } }))
    useWorkspaceProjectsStore.setState({ projects: [{
      kind: 'local', path: 'X:\\fixtures\\workspace', primaryFolder: 'X:\\fixtures\\lib',
      secondaryFolders: ['X:\\fixtures\\workspace', 'X:\\fixtures\\shared'],
      name: 'sample', state: 'foreground', running: true, loaded: true, threadCount: 0, threads: [], pinned: false
    }] })
    renderWelcome()
    const textbox = await screen.findByRole('textbox')
    await selectResearchProfile()
    textbox.textContent = 'Use the promoted primary'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith('thread/start', expect.objectContaining({
      identity: expect.objectContaining({ workspacePath: 'X:\\fixtures\\workspace' }),
      config: expect.objectContaining({ agentProfileId: 'research-profile' }),
      cwd: 'X:\\fixtures\\lib',
      runtimeWorkspaceRoots: ['X:\\fixtures\\lib', 'X:\\fixtures\\workspace', 'X:\\fixtures\\shared']
    })))
    const start = appServerSendRequest.mock.calls.find(([method]) => method === 'thread/start')
    expect(start?.[1].config).not.toHaveProperty('cwd')
    expect(start?.[1].config).not.toHaveProperty('runtimeWorkspaceRoots')
  })

  it.each(['worktree', 'local fallback'])('uses the new primary and preserves the profile and draft: %s', async (mode) => {
    const anchor = 'X:\\fixtures\\workspace'
    const primary = 'X:\\fixtures\\lib'
    const project = {
      kind: 'local' as const, path: anchor, name: 'sample',
      state: 'foreground' as const, running: true, loaded: true, threadCount: 0, threads: [], pinned: false
    }
    useWorkspaceProjectsStore.setState({ projects: [project] })
    useConnectionStore.setState((state) => ({
      capabilities: { ...state.capabilities, gitWorktrees: true, agentProfileManagement: true }
    }))
    gitListBranches.mockImplementation(async (path: string) => ({
      current: path === primary ? 'lib-main' : 'main',
      detachedHead: null,
      branches: [{ name: path === primary ? 'lib-main' : 'main', current: true }]
    }))
    listWorktreeEnvironments.mockImplementation(async (path: string) => ({
      environments: [{ id: 'setup', name: 'Setup', path: `${path}\\.craft\\environments\\setup.json`, isDefault: true }],
      selectedEnvironmentId: 'setup',
      unavailable: false
    }))
    const creation = Promise.withResolvers<never>()
    const defaultRequest = appServerSendRequest.getMockImplementation()!
    appServerSendRequest.mockImplementation(async (method: string, ...args: unknown[]) => {
      if (method === 'worktree/createAndStart') {
        return mode === 'local fallback' ? creation.promise : { thread: { id: 'thread-worktree', workspacePath: anchor } }
      }
      if (method === 'worktree/cancelCreate') creation.reject(new Error('Worktree creation was cancelled'))
      return defaultRequest(method, ...args)
    })

    renderWelcome()
    const textbox = await screen.findByRole('textbox')
    await selectResearchProfile()
    fireEvent.click(screen.getByRole('button', { name: 'Work locally' }))
    await waitFor(() => expect(listWorktreeEnvironments).toHaveBeenCalledWith(anchor))
    fireEvent.click(screen.getByRole('button', { name: 'main', exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Create worktree branch...' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), { target: { value: 'feature/old-repo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create', exact: true }))
    textbox.textContent = 'Keep this draft across primary changes'
    fireEvent.input(textbox)

    act(() => useWorkspaceProjectsStore.setState({
      projects: [{ ...project, primaryFolder: primary, secondaryFolders: [anchor] }]
    }))

    await waitFor(() => expect(gitListBranches).toHaveBeenCalledWith(primary))
    await waitFor(() => expect(listWorktreeEnvironments).toHaveBeenCalledWith(primary))
    await screen.findByRole('button', { name: 'lib-main', exact: true })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    const projectStartParams = {
      identity: expect.objectContaining({ workspacePath: anchor }),
      config: expect.objectContaining({ agentProfileId: 'research-profile' }),
      cwd: primary,
      runtimeWorkspaceRoots: [primary, anchor]
    }
    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith(
      'worktree/createAndStart',
      expect.objectContaining({
        ...projectStartParams,
        baseRef: 'lib-main',
        branchName: undefined,
        environmentPath: `${primary}\\.craft\\environments\\setup.json`
      }),
      null,
      { attachmentOwner: 'warm' }
    ))
    const worktreeStart = appServerSendRequest.mock.calls.find(([method]) => method === 'worktree/createAndStart')
    expect(worktreeStart?.[1].config).not.toHaveProperty('cwd')
    expect(worktreeStart?.[1].config).not.toHaveProperty('runtimeWorkspaceRoots')

    if (mode === 'local fallback') {
      const state = useWorktreeCreationStore.getState()
      const [anchorId] = Object.keys(state.creations)
      await act(() => state.createWithoutWorktree(anchorId))
      await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith(
        'thread/start', expect.objectContaining(projectStartParams), undefined, { attachmentOwner: 'warm' }
      ))
      const localStart = appServerSendRequest.mock.calls.find(([method]) => method === 'thread/start')
      expect(localStart?.[1].config).not.toHaveProperty('cwd')
      expect(localStart?.[1].config).not.toHaveProperty('runtimeWorkspaceRoots')
    }
    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn).toMatchObject({
      threadId: mode === 'local fallback' ? 'thread-welcome' : 'thread-worktree',
      clientUserMessageId: getRendererTestState().pendingThreadCreation?.requestId,
      text: 'Keep this draft across primary changes'
    }))
  })

  it('writes an explicit approval override in thread/start', async () => {
    serverConfig = { ...serverConfig, ...{
      Permissions: {
        DefaultApprovalPolicy: 'autoApprove'
      }
    } }

    renderWelcome()

    const approvalTrigger = await screen.findByTestId('approval-policy-trigger')
    fireEvent.click(approvalTrigger)
    fireEvent.click(screen.getByTestId('approval-policy-option-prompt'))

    const textbox = await screen.findByRole('textbox')
    textbox.textContent = 'Require approval for this thread'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn?.threadId).toBe('thread-welcome'))
    const start = appServerSendRequest.mock.calls.find(([method]) => method === 'thread/start')
    expect(start?.[1]).toEqual(expect.objectContaining({
      config: expect.objectContaining({ approvalPolicy: 'prompt' })
    }))
  })

  it('writes an explicit full-access override in thread/start', async () => {
    ;(window as Window & { __confirmDialog?: unknown }).__confirmDialog = vi.fn().mockResolvedValue(true)
    renderWelcome()

    const approvalTrigger = await screen.findByTestId('approval-policy-trigger')
    fireEvent.click(approvalTrigger)
    fireEvent.click(screen.getByTestId('approval-policy-option-autoApprove'))

    const textbox = await screen.findByRole('textbox')
    textbox.textContent = 'Allow this thread to proceed automatically'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn?.threadId).toBe('thread-welcome'))
    const start = appServerSendRequest.mock.calls.find(([method]) => method === 'thread/start')
    expect(start?.[1]).toEqual(expect.objectContaining({
      config: expect.objectContaining({ approvalPolicy: 'autoApprove' })
    }))
    expect(settingsSet).toHaveBeenCalledWith({ newChatApprovalPolicy: 'autoApprove' })
  })

  it('returns the submission to the welcome composer when thread creation fails', async () => {
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'command/list') return { commands: [] }
      if (method === 'skills/list') return { skills: [] }
      if (method === 'thread/start') throw new Error('workspace is offline')
      return {}
    })

    renderWelcome()
    const textbox = await screen.findByRole('textbox')
    textbox.textContent = 'Keep this after creation fails'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(useToastStore.getState().toasts.length).toBe(1))
    expect(getRendererTestState().pendingThreadCreation).toBeNull()
    expect(useThreadStore.getState().activeThreadId).toBeNull()
    expect(getRendererTestState().getWelcomeDraftForWorkspace('X:\\fixtures\\workspace')?.text)
      .toBe('Keep this after creation fails')
    expect(appServerSendRequest).not.toHaveBeenCalledWith('thread/delete', expect.anything())
  })

  it('limits remote Welcome @ matches to this project without searching client files', async () => {
    const projectId = 'remote:device:computer:project'
    const otherId = 'remote:device:computer:other'
    const path = 'X:\\fixtures\\workspace'
    const chat = {
      id: 'outline', displayName: 'Review outline', status: 'active' as const, originChannel: 'dotcraft-desktop',
      createdAt: '2026-12-01T00:00:00Z', lastActiveAt: '2026-12-01T00:00:00Z'
    }
    const connected = { running: true, loaded: true, threadListLoaded: true, threadCount: 1, pinned: false }
    activateTestWorkspace({ projectKey: projectId, connectionKey: projectId, connectionId: 'device-1' })
    useConversationStore.setState({ remoteWorkspaceActive: true })
    useWorkspaceProjectsStore.setState({
      foregroundProjectId: projectId,
      foregroundWorkspacePath: path,
      projects: [
        {
          ...connected, kind: 'remote', state: 'foreground', path, name: 'Project', threads: [chat],
          projectId, connectionKey: projectId, connectionId: 'device-1',
          remote: { source: 'device', hostId: 'computer', remoteProjectId: 'project' }
        },
        {
          ...connected, kind: 'local', state: 'secondary', path: '/local', name: 'Local',
          projectId: '/local', connectionKey: '/local', connectionId: 'local-1',
          threads: [{ ...chat, id: 'notes', displayName: 'Review notes' }]
        },
        {
          ...connected, kind: 'remote', state: 'secondary', path: '/other', name: 'Other',
          projectId: otherId, connectionKey: otherId, connectionId: 'device-2',
          remote: { source: 'device', hostId: 'computer', remoteProjectId: 'other' },
          threads: [{ ...chat, id: 'draft', displayName: 'Review draft' }]
        }
      ]
    })
    useThreadStore.getState().setThreadList([chat], projectId)
    renderWelcome({ remoteWorkspace: true, projectKey: projectId })

    const textbox = await screen.findByRole('textbox')
    act(() => textbox.focus())
    textbox.textContent = '@Review'
    window.getSelection()!.collapse(textbox.firstChild, textbox.textContent.length)
    fireEvent.input(textbox)
    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith(
      'thread/search', expect.objectContaining({ searchTerm: 'Review' })
    ))

    const option = screen.getByRole('option', { name: /Review outline/u })
    expect(screen.queryByRole('option', { name: /Review notes|Review draft/u })).toBeNull()
    expect(searchFiles).not.toHaveBeenCalled()
    fireEvent.click(option)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn?.inputParts).toContainEqual({
      type: 'text', text: '[@Review outline](thread://outline)'
    }))
  })

  it('resolves the remote thread before upload and keeps canonical attachment paths for the pending first turn', async () => {
    useConversationStore.setState({ remoteWorkspaceActive: true })
    const request = appServerSendRequest.getMockImplementation()!
    appServerSendRequest.mockImplementation(async (method: string, ...args: unknown[]) => method === 'thread/start'
      ? { thread: { id: 'remote-welcome', workspacePath: '/canonical', configuration: { cwd: '/worktree' } } }
      : request(method, ...args))
    renderWelcome({ remoteWorkspace: true })
    const textbox = await screen.findByRole('textbox')
    fireEvent.drop(textbox, { dataTransfer: { types: ['Files'], files: [new File(['notes'], 'notes.txt')], items: [] } })
    textbox.textContent = 'Review the remote file'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(getRendererTestState().pendingWelcomeTurn?.threadId).toBe('remote-welcome'))
    const methods = appServerSendRequest.mock.calls.map(([method]) => method)
    expect(methods.indexOf('thread/start')).toBeLessThan(methods.indexOf('fs/writeFile'))
    expect(getRendererTestState().pendingWelcomeTurn?.inputParts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'fileRef', path: expect.stringMatching(/^\/canonical\/\.craft\/attachments\//u) })
    ]))
    expect(readLocalFile).toHaveBeenCalledTimes(1)
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('restores the remote Welcome draft without queuing partial input when upload fails', async () => {
    useConversationStore.setState({ remoteWorkspaceActive: true })
    readLocalFile.mockRejectedValueOnce(new Error('local file disappeared'))
    renderWelcome({ remoteWorkspace: true })
    const textbox = await screen.findByRole('textbox')
    fireEvent.drop(textbox, { dataTransfer: { types: ['Files'], files: [new File(['notes'], 'notes.txt')], items: [] } })
    textbox.textContent = 'Keep the complete request'
    fireEvent.input(textbox)
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(useToastStore.getState().toasts.length).toBe(1))
    expect(getRendererTestState().pendingWelcomeTurn).toBeNull()
    const restored = getRendererTestState().getWelcomeDraftForWorkspace('X:\\fixtures\\workspace')
    expect(restored?.text).toBe('Keep the complete request')
    expect(restored?.files).toMatchObject([{ fileName: 'notes.txt', source: 'client' }])
  })

})

import './setupPluginRuntime'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ConversationPanel } from '../components/layout/ConversationPanel'
import { stageChatDraft } from '../components/conversation/skillRequestDraft'
import { LocaleProvider } from '../contexts/LocaleContext'
import { clearDesktopPluginRegistry } from '../plugins/desktopPluginRegistry'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useConfigStore } from '../stores/configStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useGitStore } from '../stores/gitStore'
import { activateWorkspaceResources } from '../stores/providerConnectionScope'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import type { WorkspaceResourceScope } from '../stores/workspaceResourceScope'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { useVoiceStore } from '../voice/voiceStore'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'

vi.mock('../components/conversation/ThreadHeader', () => ({ ThreadHeader: () => null }))

const first: WorkspaceResourceScope = {
  projectKey: 'C:\\workspace-a', connectionKey: 'C:\\workspace-a', connectionId: 'a-1'
}
const second: WorkspaceResourceScope = {
  projectKey: 'C:\\workspace-b', connectionKey: 'C:\\workspace-b', connectionId: 'b-1'
}
const sendRequest = vi.fn()
const configuration = { ProviderId: '', ProviderPreferences: {}, Permissions: { DefaultApprovalPolicy: 'prompt' } }

function panel(scope: WorkspaceResourceScope) {
  return <LocaleProvider><ConversationPanel
    workspacePath={scope.projectKey}
    projectKey={scope.projectKey}
    workspaceReady
  /></LocaleProvider>
}

async function activate(scope: WorkspaceResourceScope): Promise<void> {
  useConnectionStore.setState({
    status: 'connected', connectionKey: scope.connectionKey, connectionId: scope.connectionId,
    capabilities: { workspaceConfigManagement: true }
  })
  activateWorkspaceResources(scope)
  await useConfigStore.getState().refresh()
}

beforeEach(async () => {
  localStorage.clear()
  clearDesktopPluginRegistry()
  useConnectionStore.getState().reset()
  useThreadStore.getState().reset()
  useConversationStore.getState().reset()
  useWorkspaceProjectsStore.getState().reset()
  useGitStore.getState().reset()
  useComposerDraftStore.setState({ draftsByThread: {} })
  useComposerPreferencesStore.setState({ newChatApprovalPolicy: null })
  useVoiceStore.setState({
    initialized: false, recording: null, finalizing: null,
    snapshot: { model: { phase: 'missing', bytesDownloaded: 0, bytesTotal: null },
      chatGpt: { signedIn: false, enabled: true }, sessions: [], capacity: 2 }
  })
  useUIStore.setState({
    activeMainView: 'conversation', composerPrefill: null, pendingWelcomeTurn: null,
    pendingThreadCreation: null, pendingProjectThreadOpen: null,
    welcomeDraft: null, welcomeDraftsByWorkspace: {}, welcomeDraftWorkspacePath: null
  })
  sendRequest.mockReset().mockImplementation(async (method: string) => {
    if (method === 'config/read') return { config: configuration }
    if (method === 'thread/start') return new Promise(() => {})
    return {}
  })
  installDesktopApiMock({
    appServer: { sendRequest, onNotification: () => () => {} },
    settings: { get: async () => ({ locale: 'en' }), set: async () => {} },
    git: { listBranches: async () => ({ current: 'main', detachedHead: null, branches: [] }) },
    shell: { listOpenTargets: async () => [] },
    voice: undefined
  })
  activateTestWorkspace(first)
  await activate(first)
})

it('parks an input submitted during creation as a draft for the created thread', async () => {
  const ui = useUIStore.getState()
  const configuration = { providerId: 'fixture-provider', model: 'fixture-model' }
  ui.setPendingThreadCreation({
    requestId: 'creation-request', createdAt: 0, workspacePath: first.projectKey,
    text: 'First message', inputParts: [{ type: 'text', text: 'First message' }],
    threadName: 'New thread', configuration
  })
  render(panel(first))
  const textbox = await screen.findByRole('textbox')
  textbox.textContent = 'Follow-up draft'
  fireEvent.input(textbox)
  fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })
  await waitFor(() => expect(textbox.textContent).toBe(''))

  act(() => {
    ui.resolvePendingThreadCreation('creation-request', 'created-thread')
    useThreadStore.getState().setActiveThreadId('created-thread')
    useThreadStore.getState().setActiveThread({
      id: 'created-thread', displayName: 'New thread', status: 'active',
      originChannel: 'dotcraft-desktop', userId: 'local', workspacePath: first.projectKey,
      metadata: {}, turns: [], createdAt: new Date(0).toISOString(),
      lastActiveAt: new Date(0).toISOString(), configuration
    })
  })
  await waitFor(() => expect(useComposerDraftStore.getState().getDraft('created-thread'))
    .toMatchObject({ text: 'Follow-up draft' }))
})

it('previews the selected project draft and uses the shared approval preference after switching projects', async () => {
  const ui = useUIStore.getState()
  useComposerPreferencesStore.setState({ newChatApprovalPolicy: 'autoApprove' })
  ui.setWelcomeDraft({
    text: 'Draft for workspace A', images: [], mode: 'agent', model: 'Default'
  }, first.projectKey)
  ui.setWelcomeDraft({
    text: 'Draft for workspace B', images: [], mode: 'agent', model: 'Default'
  }, second.projectKey)
  const view = render(panel(first))
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Draft for workspace A'))
  const firstInput = screen.getByRole('textbox')
  firstInput.textContent = 'Edited draft for workspace A'
  fireEvent.input(firstInput)

  await act(async () => {
    await activate(second)
    view.rerender(panel(second))
  })
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Draft for workspace B'))

  await act(async () => {
    await activate(first)
    view.rerender(panel(first))
  })
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Edited draft for workspace A'))

  await act(async () => {
    await activate(second)
    view.rerender(panel(second))
  })
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Draft for workspace B'))
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

  await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/start', expect.objectContaining({
    identity: expect.objectContaining({ workspacePath: second.projectKey }),
    config: expect.objectContaining({ approvalPolicy: 'autoApprove' })
  })))
  expect(useUIStore.getState().pendingThreadCreation?.text).toBe('Draft for workspace B')
  expect(ui.getWelcomeDraftForWorkspace(first.projectKey)?.text).toBe('Edited draft for workspace A')
})

it('stages a memory edit draft into the active workspace Welcome composer without leaking into a previously visited workspace', async () => {
  const ui = useUIStore.getState()
  ui.setWelcomeDraft({ text: 'Draft in workspace A', images: [], mode: 'agent', model: 'Default' }, first.projectKey)
  const view = render(panel(first))
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Draft in workspace A'))

  await act(async () => {
    await activate(second)
    useThreadStore.getState().setActiveThreadId('thread-b')
    useThreadStore.getState().setActiveThread({
      id: 'thread-b', displayName: 'Thread in B', status: 'active',
      originChannel: 'dotcraft-desktop', userId: 'local', workspacePath: second.projectKey,
      metadata: {}, turns: [], createdAt: new Date(0).toISOString(),
      lastActiveAt: new Date(0).toISOString()
    })
    view.rerender(panel(second))
  })

  act(() => {
    stageChatDraft('Update the memory prefs.md: ', [{ type: 'text', value: 'Update the memory prefs.md: ' }])
  })

  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Update the memory prefs.md:'))
  expect(useUIStore.getState().getWelcomeDraftForWorkspace(first.projectKey)?.text).toBe('Draft in workspace A')

  await act(async () => {
    await activate(first)
    view.rerender(panel(first))
  })
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveTextContent('Draft in workspace A'))
})

import './setupPluginRuntime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { InputComposer } from '../components/conversation/InputComposer'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useComposerContextStore } from '../stores/composerContextStore'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useGitStore } from '../stores/gitStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useSideChatStore } from '../stores/sideChatStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import { useThreadStore } from '../stores/threadStore'
import { useToastStore } from '../stores/toastStore'
import { useUIStore } from '../stores/uiStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { usePendingPasteStore } from '../components/conversation/usePastedText'
import { canOpenSideChat } from '../utils/sideChat'
import { useVoiceStore } from '../voice/voiceStore'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'

const sendRequest = vi.fn()

function openSlashMenu(): HTMLElement {
  const textbox = screen.getByRole('textbox')
  fireEvent.focus(textbox)
  textbox.textContent = '/'
  const range = document.createRange()
  range.selectNodeContents(textbox)
  range.collapse(false)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
  fireEvent.input(textbox)
  return textbox
}

function submitText(text: string): void {
  const textbox = screen.getByRole('textbox')
  fireEvent.focus(textbox)
  textbox.textContent = text
  fireEvent.input(textbox)
  fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })
}

function setupActiveThread(threadId: string, conductor: boolean): void {
  const thread = {
    id: threadId,
    displayName: conductor ? 'Conductor' : 'Regular chat',
    status: 'active' as const,
    originChannel: 'dotcraft-desktop',
    createdAt: '2026-12-10T00:00:00Z',
    lastActiveAt: '2026-12-10T01:00:00Z'
  }
  useThreadStore.setState({ activeThreadId: threadId, activeThread: thread, threadList: [thread] })
  useConversationStore.setState({
    turnStatus: 'idle',
    activeTurnId: null,
    turns: [{ id: 'turn-1', userMessage: 'Hello', items: [], status: 'completed' }]
  })
  useConnectionStore.setState({
    capabilities: {
      commandManagement: true,
      manualCompaction: true,
      sideChat: true,
      skillsManagement: false,
      threadGoals: true,
      agentProfileManagement: true
    }
  })
  useOwnedThreadsStore.getState().setRecords(conductor ? [{
    pluginId: 'conductor',
    key: 'conductor',
    space: 'conductor',
    title: 'Conductor',
    threadId,
    workspacePath: 'X:\\fixtures\\chats',
    fingerprint: 'fp-1'
  }] : [])
}

describe('Conductor composer slash commands', () => {
  beforeEach(() => {
    localStorage.clear()
    useComposerContextStore.setState({ byThread: {} })
    usePendingPasteStore.setState({ pastes: [] })
    sendRequest.mockReset().mockImplementation(async (method: string) => {
      if (method === 'command/list') {
        return { commands: [{ name: '/init' }, { name: '/reload-skills' }] }
      }
      return {}
    })
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }), set: async () => undefined },
      appServer: { sendRequest, onNotification: () => () => {} },
      git: { listBranches: async () => ({ current: 'main', detachedHead: null, branches: [{ name: 'main', current: true }] }) },
      voice: undefined
    })
    useConversationStore.getState().reset()
    useConnectionStore.getState().reset()
    activateTestWorkspace()
    useSubAgentStore.getState().reset()
    useThreadStore.getState().reset()
    useWorkspaceProjectsStore.getState().reset()
    useGitStore.getState().reset()
    useOwnedThreadsStore.getState().setRecords([])
    useSideChatStore.setState({ chats: new Map() })
    useComposerPreferencesStore.setState({ followUpQueueMode: 'steer', saving: false })
    useComposerDraftStore.setState({ draftsByThread: {} })
    useToastStore.setState({ toasts: [] })
    useUIStore.setState({ composerPrefill: null, pendingWelcomeTurn: null })
    useVoiceStore.setState({
      initialized: false,
      recording: null,
      finalizing: null,
      snapshot: { model: { phase: 'missing', bytesDownloaded: 0, bytesTotal: null }, chatGpt: { signedIn: false, enabled: true }, sessions: [], capacity: 2 }
    })
  })

  afterEach(() => {
    useOwnedThreadsStore.getState().setRecords([])
  })

  it('hides Init and Side chat in Conductor slash menu while keeping them on regular chats', async () => {
    setupActiveThread('conductor-thread', true)
    expect(canOpenSideChat()).toBe(false)

    const { unmount } = render(
      <LocaleProvider>
        <InputComposer threadId="conductor-thread" workspacePath="X:\\fixtures\\chats" modelName="test-model" modelOptions={['test-model']} />
      </LocaleProvider>
    )

    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('command/list', {}))
    openSlashMenu()

    expect(await screen.findByRole('option', { name: /Compact/ })).toBeTruthy()
    expect(await screen.findByRole('option', { name: /Reload skills/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Init/ })).toBeNull()
    expect(screen.queryByRole('option', { name: /Side chat/ })).toBeNull()

    unmount()

    setupActiveThread('regular-thread', false)
    expect(canOpenSideChat()).toBe(true)

    render(
      <LocaleProvider>
        <InputComposer threadId="regular-thread" workspacePath="X:\\fixtures\\workspace" modelName="test-model" modelOptions={['test-model']} />
      </LocaleProvider>
    )

    openSlashMenu()
    expect(await screen.findByRole('option', { name: /Init/ })).toBeTruthy()
    expect(await screen.findByRole('option', { name: /Side chat/ })).toBeTruthy()
  })

  it('does not run /init or /side commands when submitted directly in Conductor', async () => {
    setupActiveThread('conductor-thread', true)

    render(
      <LocaleProvider>
        <InputComposer threadId="conductor-thread" workspacePath="X:\\fixtures\\chats" modelName="test-model" modelOptions={['test-model']} />
      </LocaleProvider>
    )

    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('command/list', {}))

    submitText('/init')
    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
      threadId: 'conductor-thread',
      input: [{ type: 'text', text: '/init' }]
    })))
    expect(sendRequest.mock.calls.some(([method]) => method === 'command/execute')).toBe(false)

    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null })
    submitText('/side quick check')
    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
      threadId: 'conductor-thread',
      input: [{ type: 'text', text: '/side quick check' }]
    })))
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/fork')).toBe(false)
    expect(useSideChatStore.getState().chats.size).toBe(0)
    expect(useToastStore.getState().toasts).toEqual([])
  })
})

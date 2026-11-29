import './setupPluginRuntime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { InputComposer } from '../components/conversation/InputComposer'
import { ConversationPanel } from '../components/layout/ConversationPanel'
import { clearDesktopPluginRegistry } from '../plugins/desktopPluginRegistry'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useComposerContextStore } from '../stores/composerContextStore'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useGitStore } from '../stores/gitStore'
import { useSkillsStore } from '../stores/skillsStore'
import { useThreadStore } from '../stores/threadStore'
import { useToastStore } from '../stores/toastStore'
import { useUIStore } from '../stores/uiStore'
import { useVoiceStore } from '../voice/voiceStore'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'
import type { Thread } from '../types/thread'

vi.mock('../components/conversation/ThreadHeader', () => ({ ThreadHeader: () => null }))
vi.mock('../components/conversation/MessageStream', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/conversation/MessageStream')>()
  return { ...actual, MessageStream: () => null }
})

const workspacePath = 'C:\\workspace'

function makeThread(id: string): Thread {
  const now = '2026-11-29T00:00:00.000Z'
  return {
    id,
    displayName: id,
    status: 'active',
    originChannel: 'dotcraft-desktop',
    userId: 'local',
    metadata: {},
    turns: [],
    workspacePath,
    createdAt: now,
    lastActiveAt: now
  } as Thread
}

describe('InputComposer per-thread draft isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    clearDesktopPluginRegistry()
    useConnectionStore.getState().reset()
    useConversationStore.getState().reset()
    useConversationStore.setState({ remoteWorkspaceActive: false })
    useGitStore.getState().reset()
    useThreadStore.getState().reset()
    releaseThreadState('thread-a')
    releaseThreadState('thread-b')
    releaseThreadState('thread-c')
    releaseThreadState('created-1')
    useComposerDraftStore.setState({ draftsByThread: {} })
    useComposerContextStore.setState({ byThread: {}, restoreRequests: {} })
    useSkillsStore.setState({ skills: [], loading: false, error: null })
    useToastStore.setState({ toasts: [] })
    useVoiceStore.setState({ initialized: true, recording: null, finalizing: null })
    useUIStore.setState({
      activeMainView: 'conversation',
      composerPrefill: null,
      composerImageAttachmentRequest: null,
      pendingWelcomeTurn: null,
      pendingThreadCreation: null,
      pendingProjectThreadOpen: null,
      planApprovalDismissed: {},
      welcomeDraft: null,
      welcomeDraftsByWorkspace: {}
    })
    useConnectionStore.setState({ status: 'connected', capabilities: {} })
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }), set: vi.fn().mockResolvedValue(undefined) },
      appServer: { sendRequest: vi.fn().mockResolvedValue({}), onNotification: () => () => {} },
      git: { listBranches: async () => ({ current: 'main', detachedHead: null, branches: [] }) },
      file: { readFile: vi.fn().mockResolvedValue('{}') },
      shell: { listOpenTargets: vi.fn().mockResolvedValue([]) },
      workspace: { saveImageToTemp: vi.fn(), getPathForFile: vi.fn() },
      voice: undefined
    })
    activateTestWorkspace()
  })

  it('clears text and attachments when switching to an empty thread and restores them on return', () => {
    useComposerDraftStore.getState().saveDraft('thread-a', {
      text: 'Draft for A',
      segments: [{ type: 'text', value: 'Draft for A' }],
      images: [{
        tempPath: 'C:\\temp\\a.png',
        dataUrl: 'data:image/png;base64,AAAA',
        fileName: 'a.png',
        mimeType: 'image/png'
      }],
      files: [{ path: 'C:\\workspace\\spec.md', fileName: 'spec.md', size: 128 }]
    })

    const view = render(
      <LocaleProvider>
        <InputComposer threadId="thread-a" workspacePath={workspacePath} />
      </LocaleProvider>
    )

    expect(screen.getByRole('textbox').textContent).toBe('Draft for A')
    expect(screen.getByRole('button', { name: /a\.png/ })).toBeInTheDocument()
    expect(screen.getByText('spec.md')).toBeInTheDocument()

    view.rerender(
      <LocaleProvider>
        <InputComposer threadId="thread-b" workspacePath={workspacePath} />
      </LocaleProvider>
    )

    expect(screen.getByRole('textbox').textContent).toBe('')
    expect(screen.queryByRole('button', { name: /a\.png/ })).toBeNull()
    expect(screen.queryByText('spec.md')).toBeNull()
    expect(useComposerDraftStore.getState().getDraft('thread-b')).toBeNull()

    view.rerender(
      <LocaleProvider>
        <InputComposer threadId="thread-a" workspacePath={workspacePath} />
      </LocaleProvider>
    )

    expect(screen.getByRole('textbox').textContent).toBe('Draft for A')
    expect(screen.getByRole('button', { name: /a\.png/ })).toBeInTheDocument()
    expect(screen.getByText('spec.md')).toBeInTheDocument()
  })

  it('preserves a saved draft when switching away immediately without waiting for timers', () => {
    useComposerDraftStore.getState().saveDraft('thread-a', {
      text: 'Keep me intact',
      segments: [{ type: 'text', value: 'Keep me intact' }],
      images: [],
      files: []
    })

    const view = render(
      <LocaleProvider>
        <InputComposer threadId="thread-a" workspacePath={workspacePath} />
      </LocaleProvider>
    )

    view.rerender(
      <LocaleProvider>
        <InputComposer threadId="thread-c" workspacePath={workspacePath} />
      </LocaleProvider>
    )

    expect(screen.getByRole('textbox').textContent).toBe('')
    expect(useComposerDraftStore.getState().getDraft('thread-a')?.text).toBe('Keep me intact')
  })

  it('migrates an unsent draft typed during thread creation to the resolved thread', () => {
    const requestId = 'req-creating-1'
    const createdThread = makeThread('created-1')
    useUIStore.getState().setPendingThreadCreation({
      requestId,
      createdAt: Date.now(),
      workspacePath,
      text: 'Initial welcome turn',
      inputParts: [{ type: 'text', text: 'Initial welcome turn' }],
      threadName: 'New thread',
      configuration: { mode: 'agent' }
    })

    render(
      <LocaleProvider>
        <ConversationPanel workspacePath={workspacePath} />
      </LocaleProvider>
    )

    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Follow-up typed while creating'
    fireEvent.input(textbox)

    act(() => {
      openThreadState(createdThread.id)
      useUIStore.getState().resolvePendingThreadCreation(requestId, createdThread.id)
      useThreadStore.setState({
        activeThreadId: createdThread.id,
        activeThread: createdThread,
        threadList: [createdThread]
      })
    })

    expect(screen.getByRole('textbox').textContent).toBe('Follow-up typed while creating')
    expect(useComposerDraftStore.getState().getDraft(requestId)).toBeNull()
    expect(useComposerDraftStore.getState().getDraft(createdThread.id)?.text).toBe('Follow-up typed while creating')
  })
})

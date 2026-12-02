import { useComposerContextStore } from '../stores/composerContextStore'
import { usePendingPasteStore } from '../components/conversation/usePastedText'
import './setupPluginRuntime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { InputComposer } from '../components/conversation/InputComposer'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useConversationStore } from '../stores/conversationStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import { useThreadStore } from '../stores/threadStore'
import { useToastStore } from '../stores/toastStore'
import { useUIStore } from '../stores/uiStore'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useGitStore } from '../stores/gitStore'
import { useVoiceStore } from '../voice/voiceStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'
import { captureComposerVoiceSubmitter } from '../voice/composerDraftBridge'
import { generatePromptSuggestion } from '../utils/promptSuggestion'

vi.mock('../utils/promptSuggestion', () => ({ generatePromptSuggestion: vi.fn(), logPromptSuggestion: vi.fn() }))

const sendRequest = vi.fn()
const onOptimisticEcho = vi.fn()
const readLocalFile = vi.fn()
const statLocalFile = vi.fn()
const workspaceRoots = ['X:\\fixtures\\workspace', 'X:\\fixtures\\shared']

function setLocalProject(): void {
  useWorkspaceProjectsStore.setState({ projects: [{
    kind: 'local',
    path: workspaceRoots[0],
    secondaryFolders: workspaceRoots.slice(1),
    name: 'workspace',
    state: 'foreground',
    running: true,
    loaded: true,
    threadCount: 0,
    threads: [],
    pinned: false
  }] })
}

function renderComposer(captureTurnSettings?: Parameters<typeof InputComposer>[0]['captureTurnSettings']): void {
  render(
    <LocaleProvider>
      <InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" modelName="test-model" modelOptions={['test-model']} onOptimisticEcho={onOptimisticEcho} captureTurnSettings={captureTurnSettings} />
    </LocaleProvider>
  )
}

function draft(text: string): HTMLElement {
  const textbox = screen.getByRole('textbox')
  textbox.textContent = text
  fireEvent.input(textbox)
  return textbox
}

async function enterGoalMode(): Promise<void> {
  const textbox = screen.getByRole('textbox')
  fireEvent.focus(textbox)
  textbox.textContent = '/'
  const range = document.createRange()
  range.selectNodeContents(textbox)
  range.collapse(false)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
  fireEvent.input(textbox)
  fireEvent.click(await screen.findByRole('option', { name: /Goal/ }))
}

describe('InputComposer follow-up routing', () => {
  beforeEach(() => {
    vi.mocked(generatePromptSuggestion).mockReset().mockResolvedValue(null)
    localStorage.clear()
    useComposerContextStore.setState({ byThread: {} })
    usePendingPasteStore.setState({ pastes: [] })
    sendRequest.mockReset().mockResolvedValue({})
    onOptimisticEcho.mockReset()
    readLocalFile.mockReset().mockResolvedValue({ dataBase64: 'bm90ZXM=' })
    statLocalFile.mockReset().mockResolvedValue({ sizeBytes: 5 })
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }), set: async () => undefined },
      appServer: { sendRequest, onNotification: () => () => {} },
      git: { listBranches: async () => ({ current: 'main', detachedHead: null, branches: [{ name: 'main', current: true }] }) },
      workspace: { getPathForFile: (file) => `X:\\fixtures\\workspace\\${file.name}`, attachments: { readLocalFile, statLocalFile } },
      voice: undefined
    })
    useConversationStore.getState().reset()
    useConnectionStore.getState().reset()
    activateTestWorkspace()
    useSubAgentStore.getState().reset()
    useThreadStore.getState().reset()
    useWorkspaceProjectsStore.getState().reset()
    useGitStore.getState().reset()
    useComposerPreferencesStore.setState({ followUpQueueMode: 'steer', saving: false })
    useComposerDraftStore.setState({ draftsByThread: {} })
    useToastStore.setState({ toasts: [] })
    useUIStore.setState({ composerPrefill: null, pendingWelcomeTurn: null })
    useVoiceStore.setState({ initialized: false, recording: null, finalizing: null,
      snapshot: { model: { phase: 'missing', bytesDownloaded: 0, bytesTotal: null }, chatGpt: { signedIn: false, enabled: true }, sessions: [], capacity: 2 } })
    useConversationStore.setState({ turnStatus: 'running', activeTurnId: 'turn-123' })
  })

  it('waits for the selected model before submitting once and preserves the draft on capture failure', async () => {
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null })
    let reject!: (error: Error) => void
    const capture = vi.fn(() => new Promise<never>((_resolve, fail) => { reject = fail }))
    renderComposer(capture)
    const textbox = draft('Keep this draft')
    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })
    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })
    expect(capture).toHaveBeenCalledTimes(1)
    expect(sendRequest.mock.calls.some(([method]) => method === 'turn/start')).toBe(false)
    await act(async () => reject(new DOMException('Selection failed', 'AbortError')))
    expect(textbox.textContent).toBe('Keep this draft')
    expect(sendRequest.mock.calls.some(([method]) => method === 'turn/start')).toBe(false)
  })

  it.each(['enter', 'button'] as const)('starts a turn and notifies when submitted by %s', async (submission) => {
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null })
    renderComposer()
    const textbox = draft('new request')
    if (submission === 'enter') fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })
    else fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
      threadId: 'thread-1', input: [{ type: 'text', text: 'new request' }]
    })))
    expect(onOptimisticEcho).toHaveBeenCalledTimes(1)
  })

  it('synchronizes Project roots before queueing a maintenance submission without notifying', async () => {
    setLocalProject()
    const project = useWorkspaceProjectsStore.getState().projects[0]
    const promotedRoots = ['X:\\fixtures\\lib', ...workspaceRoots]
    useWorkspaceProjectsStore.setState({ projects: [{
      ...project, primaryFolder: promotedRoots[0], secondaryFolders: workspaceRoots
    }] })
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null, maintenanceKind: 'compacting' })
    let resume!: () => void
    sendRequest.mockImplementation((method: string) => method === 'thread/resume'
      ? new Promise<void>((resolve) => { resume = resolve })
      : Promise.resolve({}))
    renderComposer()
    fireEvent.keyDown(draft('after compaction'), { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/resume', {
      threadId: 'thread-1', runtimeWorkspaceRoots: promotedRoots
    }))
    expect(sendRequest).not.toHaveBeenCalledWith('turn/enqueue', expect.anything())
    await act(async () => resume())
    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/enqueue', expect.objectContaining({
      threadId: 'thread-1', clientUserMessageId: expect.any(String), input: [{ type: 'text', text: 'after compaction' }]
    })))
    expect(onOptimisticEcho).not.toHaveBeenCalled()
  })

  it('restores the queued draft without enqueueing when workspace synchronization fails', async () => {
    setLocalProject()
    useComposerPreferencesStore.getState().hydrate({ followUpQueueMode: 'queue' })
    sendRequest.mockImplementation((method: string) => method === 'thread/resume'
      ? Promise.reject(new Error('workspace update failed'))
      : Promise.resolve({}))
    renderComposer()
    const textbox = draft('keep this request')
    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(useToastStore.getState().toasts.length).toBe(1))
    expect(sendRequest).toHaveBeenCalledWith('thread/resume', { threadId: 'thread-1', runtimeWorkspaceRoots: workspaceRoots })
    expect(sendRequest).not.toHaveBeenCalledWith('turn/enqueue', expect.anything())
    expect(useConversationStore.getState().queuedInputs).toEqual([])
    expect(textbox).toHaveTextContent('keep this request')
    expect(onOptimisticEcho).not.toHaveBeenCalled()
  })

  it('changes mode without requesting send positioning', async () => {
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null })
    useThreadStore.setState({ activeThreadId: 'thread-1' })
    renderComposer()
    await act(async () => {
      fireEvent.keyDown(draft('/plan'), { key: 'Enter', code: 'Enter' })
    })

    expect(sendRequest).toHaveBeenCalledWith('thread/mode/set', { threadId: 'thread-1', mode: 'plan' })
    expect(onOptimisticEcho).not.toHaveBeenCalled()
    expect(sendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('notifies for /init only once the expanded prompt has a local turn echo', async () => {
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null })
    let expand!: (result: unknown) => void
    sendRequest.mockImplementation((method: string) => method === 'command/execute'
      ? new Promise((resolve) => { expand = resolve })
      : Promise.resolve({}))
    renderComposer()
    fireEvent.keyDown(draft('/init'), { key: 'Enter', code: 'Enter' })

    await waitFor(() => expect(expand).toBeDefined())
    expect(onOptimisticEcho).not.toHaveBeenCalled()
    await act(async () => expand({ handled: true, expandedPrompt: 'Initialize this workspace' }))
    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
      input: [{ type: 'text', text: 'Initialize this workspace' }]
    })))
    expect(onOptimisticEcho).toHaveBeenCalledTimes(1)
  })

  it.each(['idle', 'running'] as const)('notifies for goal input only when it starts a turn from %s', async (status) => {
    setLocalProject()
    useConversationStore.setState({ turnStatus: status, activeTurnId: status === 'running' ? 'turn-123' : null })
    useConnectionStore.setState({ capabilities: { threadGoals: true } })
    let setGoal: ((result: unknown) => void) | undefined
    sendRequest.mockImplementation((method: string) => {
      if (method === 'thread/goal/get') return Promise.resolve({ goal: null })
      if (method === 'thread/goal/set') return new Promise((resolve) => { setGoal = resolve })
      return Promise.resolve({})
    })
    renderComposer()
    await enterGoalMode()
    fireEvent.keyDown(draft('Finish this objective'), { key: 'Enter', code: 'Enter' })

    if (status === 'idle') {
      await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
        sentAsGoal: true,
        input: [{ type: 'text', text: 'Finish this objective' }]
      })))
      expect(sendRequest).not.toHaveBeenCalledWith('thread/goal/set', expect.anything())
      expect(onOptimisticEcho).toHaveBeenCalledTimes(1)
    } else {
      await waitFor(() => expect(setGoal).toBeDefined())
      expect(onOptimisticEcho).not.toHaveBeenCalled()
      await act(async () => setGoal?.({}))
      await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/enqueue', expect.objectContaining({
        sentAsGoal: true, clientUserMessageId: expect.any(String), input: [{ type: 'text', text: 'Finish this objective' }]
      })))
      expect(sendRequest).toHaveBeenCalledWith('thread/resume', { threadId: 'thread-1', runtimeWorkspaceRoots: workspaceRoots })
      expect(onOptimisticEcho).not.toHaveBeenCalled()
    }
  })

  it.each([
    ['steer', 'turn/enqueue', 'turn/steer'],
    ['queue', 'turn/steer', 'turn/enqueue']
  ] as const)('sends a running follow-up opposite to %s with Ctrl+Enter', async (mode, method, preferred) => {
    setLocalProject()
    useComposerPreferencesStore.getState().hydrate({ followUpQueueMode: mode })
    renderComposer()
    fireEvent.keyDown(draft('one-off follow-up'), { key: 'Enter', ctrlKey: true })

    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith(method, expect.objectContaining({
      threadId: 'thread-1', input: [{ type: 'text', text: 'one-off follow-up' }]
    })))
    expect(sendRequest).not.toHaveBeenCalledWith(preferred, expect.anything())
  })

  it('returns an edited queued message to its place even when follow-ups steer', async () => {
    const entry = (id: string) => ({
      id, threadId: 'thread-1', displayText: id, status: 'queued' as const, createdAt: '2025-01-01T00:00:00Z',
      nativeInputParts: [{ type: 'text' as const, text: id }]
    })
    useConversationStore.setState({ queuedInputs: [entry('first'), entry('middle'), entry('last')] })
    sendRequest.mockImplementation(async (method: string, params: { orderedQueuedInputIds?: string[] }) => {
      if (method === 'turn/queue/remove') return { queuedInputs: [entry('first'), entry('last')] }
      if (method === 'turn/enqueue') return { queuedInput: entry('edited'), queuedInputs: [entry('first'), entry('last'), entry('edited')] }
      if (method === 'turn/queue/reorder') return { queuedInputs: params.orderedQueuedInputIds!.map(entry) }
      return {}
    })
    renderComposer()
    fireEvent.click(screen.getAllByRole('button', { name: 'Queued message actions' })[1])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit queued message' }))
    await screen.findByRole('button', { name: 'Queue message' })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/queue/reorder', {
      threadId: 'thread-1', orderedQueuedInputIds: ['first', 'edited', 'last']
    }))
    expect(sendRequest).not.toHaveBeenCalledWith('turn/steer', expect.anything())
    expect(sendRequest).not.toHaveBeenCalledWith('thread/resume', expect.anything())
    expect(onOptimisticEcho).not.toHaveBeenCalled()
  })

  it.each(['queue', 'steer'] as const)('echoes a %s input and restores its draft and attachments on failure without fallback', async (mode) => {
    setLocalProject()
    useComposerPreferencesStore.getState().hydrate({ followUpQueueMode: mode })
    useConversationStore.setState({ turns: [{
      id: 'turn-123', threadId: 'thread-1', status: 'running', items: [], startedAt: '2025-01-01T00:00:00Z'
    }] })
    const method = mode === 'queue' ? 'turn/enqueue' : 'turn/steer'
    let fail!: (reason: unknown) => void
    sendRequest.mockImplementation((name: string) => name === method
      ? new Promise((_resolve, reject) => { fail = reject })
      : Promise.resolve({}))
    renderComposer()
    fireEvent.drop(screen.getByRole('textbox'), {
      dataTransfer: {
        types: ['Files'],
        files: [new File(['notes'], 'notes.md', { type: 'text/markdown' })],
        items: []
      }
    })
    const textbox = draft('keep attached request')
    fireEvent.keyDown(textbox, { key: 'Enter' })
    await waitFor(() => expect(fail).toBeDefined())
    const echoed = useConversationStore.getState().queuedInputs
    expect(echoed).toMatchObject([{
      threadId: 'thread-1', displayText: expect.stringContaining('keep attached request'),
      status: mode === 'steer' ? 'guidancePending' : 'queued',
      clientUserMessageId: expect.any(String)
    }])
    expect(useConversationStore.getState().turns[0].items).toEqual([])
    expect(onOptimisticEcho).toHaveBeenCalledTimes(mode === 'steer' ? 1 : 0)

    await act(async () => fail(new Error('turn changed')))
    await waitFor(() => expect(useConversationStore.getState().queuedInputs).toEqual([]))
    expect(textbox).toHaveTextContent('keep attached request')
    expect(screen.getByText('notes.md')).toBeInTheDocument()
    expect(sendRequest).toHaveBeenCalledWith(method, expect.objectContaining({
      clientUserMessageId: echoed[0].clientUserMessageId,
      input: expect.arrayContaining([expect.objectContaining({ type: 'fileRef', path: 'X:\\fixtures\\workspace\\notes.md' })])
    }))
    expect(sendRequest).not.toHaveBeenCalledWith(mode === 'queue' ? 'turn/steer' : 'turn/enqueue', expect.anything())
    expect(sendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
    if (mode === 'steer') expect(sendRequest).not.toHaveBeenCalledWith('thread/resume', expect.anything())
    expect(onOptimisticEcho).toHaveBeenCalledTimes(mode === 'steer' ? 1 : 0)
  })

  it('restores a failed submission above text typed while it was in flight', async () => {
    let fail!: (reason: unknown) => void
    sendRequest.mockImplementation((name: string) => name === 'turn/start'
      ? new Promise((_resolve, reject) => { fail = reject })
      : Promise.resolve({}))
    useConversationStore.setState({ turnStatus: 'idle', activeTurnId: null })
    renderComposer()
    const textbox = draft('first request')
    fireEvent.keyDown(textbox, { key: 'Enter', code: 'Enter' })
    await waitFor(() => expect(fail).toBeDefined())
    await waitFor(() => expect(textbox.textContent).toBe(''))
    draft('second request')
    await act(async () => fail(new Error('offline')))
    await waitFor(() => expect(useToastStore.getState().toasts.length).toBe(1))
    const restored = screen.getByRole('textbox').textContent ?? ''
    expect(restored).toContain('first request')
    expect(restored.indexOf('second request')).toBeGreaterThan(restored.indexOf('first request'))
    expect(onOptimisticEcho).toHaveBeenCalledTimes(1)
  })
  it.each(['idle', 'queue', 'steer'] as const)('prepares remote attachments before %s wire input and echo, then reuses uploads after rejected submission', async (flow) => {
    useConversationStore.setState({ remoteWorkspaceActive: true, turnStatus: flow === 'idle' ? 'idle' : 'running' })
    useComposerPreferencesStore.getState().hydrate({ followUpQueueMode: flow === 'idle' ? 'queue' : flow })
    const method = flow === 'idle' ? 'turn/start' : flow === 'queue' ? 'turn/enqueue' : 'turn/steer'
    let finishUpload!: (result: unknown) => void
    let rejectSubmission = true
    sendRequest.mockImplementation((name: string) => {
      if (name === 'fs/writeFile') return new Promise((resolve) => { finishUpload = resolve })
      if (name === method && rejectSubmission) return Promise.reject(new Error('retry this submission'))
      return Promise.resolve({})
    })
    renderComposer()
    fireEvent.drop(screen.getByRole('textbox'), { dataTransfer: { types: ['Files'], files: [new File(['notes'], 'notes.md')], items: [] } })
    const textbox = draft('send with file')
    fireEvent.keyDown(textbox, { key: 'Enter' })
    await waitFor(() => expect(finishUpload).toBeDefined())
    expect(sendRequest.mock.calls.some(([name]) => name === method)).toBe(false)
    expect(onOptimisticEcho).not.toHaveBeenCalled()
    expect(useConversationStore.getState().queuedInputs).toEqual([])
    expect(textbox.textContent).toBe('')
    await act(async () => finishUpload({}))
    await waitFor(() => expect(sendRequest.mock.calls.some(([name]) => name === method)).toBe(true))
    await waitFor(() => expect(textbox.textContent).toBe('send with file'))
    const input = sendRequest.mock.calls.find(([name]) => name === method)?.[1].input
    expect(input).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'fileRef', path: expect.stringContaining('.craft') })]))
    expect(JSON.stringify(input)).not.toContain('bm90ZXM=')
    rejectSubmission = false
    fireEvent.keyDown(textbox, { key: 'Enter' })
    await waitFor(() => expect(sendRequest.mock.calls.filter(([name]) => name === method)).toHaveLength(2))
    expect(readLocalFile).toHaveBeenCalledTimes(1)
    expect(sendRequest.mock.calls.filter(([name]) => name === 'fs/writeFile')).toHaveLength(1)
  })

  it.each(['idle', 'queue', 'steer', 'init', 'goal'] as const)('preserves the next draft while %s attachments upload', async (flow) => {
    useConversationStore.setState({ remoteWorkspaceActive: true, turnStatus: flow === 'queue' || flow === 'steer' ? 'running' : 'idle' })
    useConnectionStore.setState({ capabilities: { threadGoals: true } })
    useComposerPreferencesStore.getState().hydrate({ followUpQueueMode: flow === 'steer' ? 'steer' : 'queue' })
    const method = flow === 'queue' ? 'turn/enqueue' : flow === 'steer' ? 'turn/steer' : 'turn/start'
    let finishUpload!: (result: unknown) => void
    sendRequest.mockImplementation((name: string) => {
      if (name === 'fs/writeFile') return new Promise((resolve) => { finishUpload = resolve })
      if (name === 'command/execute') return Promise.resolve({ handled: true, expandedPrompt: 'Initialize this workspace' })
      return Promise.resolve({})
    })
    renderComposer()
    if (flow === 'goal') await enterGoalMode()
    const textbox = screen.getByRole('textbox')
    fireEvent.drop(textbox, { dataTransfer: { types: ['Files'], files: [new File(['notes'], 'notes.md')], items: [] } })
    fireEvent.keyDown(draft(flow === 'init' ? '/init' : 'send with file'), { key: 'Enter' })
    await waitFor(() => expect(finishUpload).toBeDefined())
    expect(textbox.textContent).toBe('')
    expect(sendRequest.mock.calls.some(([name]) => name === method)).toBe(false)

    draft('next request')
    fireEvent.drop(textbox, { dataTransfer: { types: ['Files'], files: [new File(['next'], 'next.md')], items: [] } })
    const nextContext = { id: 'next-comment', kind: 'diffAnnotation' as const, path: '/next.ts', side: 'right' as const, startLine: 1, endLine: 1, comment: 'next comment' }
    act(() => useComposerContextStore.getState().addContext('thread-1', nextContext))
    await act(async () => finishUpload({}))

    await waitFor(() => expect(sendRequest.mock.calls.some(([name]) => name === method)).toBe(true))
    const input = JSON.stringify(sendRequest.mock.calls.find(([name]) => name === method)?.[1].input)
    expect(input).toContain('notes.md')
    expect(input).not.toContain('next request')
    expect(input).not.toContain('next.md')
    expect(input).not.toContain('next comment')
    expect(textbox.textContent).toBe('next request')
    expect(screen.getByText('next.md')).toBeInTheDocument()
    expect(useComposerContextStore.getState().getContexts('thread-1')).toEqual([nextContext])
  })

  it('restores a failed upload above the next draft without losing either set of attachments', async () => {
    useConversationStore.setState({ remoteWorkspaceActive: true })
    let failUpload!: (reason: unknown) => void
    sendRequest.mockImplementation((name: string) => name === 'fs/writeFile'
      ? new Promise((_resolve, reject) => { failUpload = reject })
      : Promise.resolve({}))
    renderComposer()
    const textbox = screen.getByRole('textbox')
    fireEvent.drop(textbox, { dataTransfer: { types: ['Files'], files: [new File(['notes'], 'notes.md')], items: [] } })
    fireEvent.keyDown(draft('keep all attachments'), { key: 'Enter' })
    await waitFor(() => expect(failUpload).toBeDefined())
    draft('next request')
    fireEvent.drop(textbox, { dataTransfer: { types: ['Files'], files: [new File(['next'], 'next.md')], items: [] } })
    await act(async () => failUpload(new Error('upload failed')))

    expect(textbox.textContent).toBe('keep all attachments\n\nnext request')
    expect(screen.getByText('notes.md')).toBeInTheDocument()
    expect(screen.getByText('next.md')).toBeInTheDocument()
    expect(sendRequest.mock.calls.some(([name]) => name.startsWith('turn/'))).toBe(false)
    expect(useConversationStore.getState().queuedInputs).toEqual([])
  })

  it('prepares voice override images and goal path references instead of reading the visible composer', async () => {
    useConversationStore.setState({ remoteWorkspaceActive: true, turnStatus: 'idle', activeTurnId: null })
    useConnectionStore.setState({ capabilities: { threadGoals: true } })
    renderComposer()
    await enterGoalMode()
    const submit = captureComposerVoiceSubmitter('thread-1')!
    await act(async () => submit({
      text: 'Voice goal', segments: [{ type: 'text', value: 'Voice goal' }], files: [],
      images: [{ tempPath: 'C:/temp/voice.png', dataUrl: 'data:image/png;base64,bm90ZXM=', fileName: 'voice.png', mimeType: 'image/png', source: 'client' }]
    }))
    const turnStart = sendRequest.mock.calls.find(([method]) => method === 'turn/start')?.[1]
    expect(turnStart?.sentAsGoal).toBe(true)
    const goal = turnStart?.input?.[0]?.text
    expect(goal).toContain('Voice goal')
    expect(goal).toContain('.craft')
    expect(goal).not.toContain('C:/temp/voice.png')
    expect(sendRequest).not.toHaveBeenCalledWith('thread/goal/set', expect.anything())
    expect(readLocalFile).toHaveBeenCalledWith({ path: 'C:/temp/voice.png' })
  })

})

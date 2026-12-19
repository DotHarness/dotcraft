import './setupPluginRuntime'
import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InputComposer } from '../components/conversation/InputComposer'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useConversationStore } from '../stores/conversationStore'
import { registerThreadConnection, releaseThreadConnection } from '../stores/threadConnectionStore'
import { useVoiceStore } from '../voice/voiceStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import type { QueuedTurnInput } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace } from './workspaceResourceFixtures'

const mainRequest = vi.fn()
const request = vi.fn()
const submitOverride = vi.fn()
const threadId = 'side-thread'
const chatKey = 'local-tab-key'
const workspacePath = '/workspace'
const timestamp = '2026-12-01T00:00:00Z'

function entry(id: string): QueuedTurnInput {
  return { id, threadId, displayText: id, status: 'queued', createdAt: timestamp }
}

const mainQueue = [{ ...entry('main'), threadId: 'main-thread' }]
const hidden = { ...entry('task'), triggerKind: 'terminal' as const }

function renderSide(items: QueuedTurnInput[] = [], options: {
  running?: boolean
  compacting?: boolean
  cancelled?: boolean
  paused?: boolean
  remote?: boolean
} = {}) {
  const { running = true, compacting = false, cancelled, paused } = options
  const getQueuedInputs = () => items
  function SideComposer() {
    const [queuedInputs, setQueue] = useState(items)
    return (
      <InputComposer
        threadId={chatKey}
        sessionThreadId={threadId}
        workspacePath={workspacePath}
        remoteWorkspace={options.remote}
        variant="sideChat"
        minimalChrome
        submitOverride={submitOverride}
        runtime={{
          running, interrupting: false, onStop: vi.fn(), contextUsage: null, showsProviderUsage: false,
          turns: cancelled ? [{ threadId, id: 'stopped', status: 'cancelled', items: [], startedAt: timestamp }] : [],
          queue: {
            threadId, activeTurnId: running ? 'side-turn' : null, compacting, paused, queuedInputs, request,
            getQueuedInputs,
            setQueuedInputs: (next) => { items = next; setQueue(next) }
          }
        }}
      />
    )
  }

  render(<LocaleProvider><SideComposer /><ConfirmDialogHost /></LocaleProvider>)
  return getQueuedInputs
}

function type(text: string): HTMLElement {
  const textbox = screen.getByRole('textbox')
  textbox.textContent = text
  fireEvent.input(textbox)
  return textbox
}

describe('Side chat Composer queue', () => {
  beforeEach(() => {
    localStorage.clear()
    mainRequest.mockReset().mockResolvedValue({})
    request.mockReset().mockResolvedValue({})
    submitOverride.mockReset()
    installDesktopApiMock({ appServer: { sendRequest: mainRequest }, voice: undefined })
    activateTestWorkspace()
    useVoiceStore.setState({ initialized: true, recording: null, finalizing: null })
    useComposerPreferencesStore.setState({ followUpQueueMode: 'steer' })
    useComposerDraftStore.setState({ draftsByThread: {} })
    useConversationStore.setState({ queuedInputs: mainQueue, activeTurnId: 'main-turn', turnStatus: 'running' })
    useWorkspaceProjectsStore.setState({ projects: [{
      kind: 'local', path: workspacePath, name: 'workspace', state: 'foreground', running: true,
      loaded: true, threadCount: 0, threads: [], pinned: false
    }] })
  })

  it.each([
    ['queue', false, 'turn/enqueue'],
    ['queue', true, 'turn/steer'],
    ['steer', true, 'turn/enqueue']
  ] as const)('uses %s preference and Ctrl=%s only on the side connection', async (mode, ctrlKey, method) => {
    useComposerPreferencesStore.setState({ followUpQueueMode: mode })
    const getQueue = renderSide()
    const textbox = type('follow up')
    fireEvent.keyDown(textbox, { key: 'Enter', ctrlKey })
    await waitFor(() => expect(request).toHaveBeenCalledWith(method, expect.objectContaining({
      threadId, input: [{ type: 'text', text: 'follow up' }],
      ...(method === 'turn/steer' && { expectedTurnId: 'side-turn' })
    })))
    expect(request).toHaveBeenCalledTimes(1)
    expect(submitOverride).not.toHaveBeenCalled()
    expect(getQueue()).toMatchObject([{ threadId, status: method === 'turn/steer' ? 'guidancePending' : 'queued' }])
    expect(useConversationStore.getState().queuedInputs).toEqual(mainQueue)
  })

  it('pastes, queues and loads the same image on the worker connection', async () => {
    const source = { connectionKey: 'worker', connectionId: 'worker-1' }
    const path = '/worker/.craft/attachments/images/shot.png'
    const saveImageToTemp = vi.fn().mockResolvedValue({ path })
    const readImageAsDataUrl = vi.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,AQID' })
    registerThreadConnection(threadId, { ...source, threadId, workspaceKey: '/worker', capabilities: null })
    try {
      installDesktopApiMock({ appServer: { sendRequest: mainRequest }, workspace: { saveImageToTemp, readImageAsDataUrl }, voice: undefined })
      renderSide()
      const textbox = screen.getByRole('textbox')
      const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })
      fireEvent.paste(textbox, { clipboardData: { items: [{ type: file.type, getAsFile: () => file }] } })
      await screen.findByRole('button', { name: 'Preview image shot.png' })
      expect(saveImageToTemp).toHaveBeenCalledWith(expect.objectContaining({ source }))
      fireEvent.keyDown(textbox, { key: 'Enter', ctrlKey: true })
      await waitFor(() => expect(request).toHaveBeenCalledWith('turn/enqueue', expect.objectContaining({
        threadId, input: [expect.objectContaining({ type: 'localImage', path })]
      })))
      await waitFor(() => expect(readImageAsDataUrl).toHaveBeenCalledWith(expect.objectContaining({ path, source })))
    } finally {
      releaseThreadConnection(threadId)
    }
  })

  it('uploads a followed thread’s queued file to its own connection, not the local foreground', async () => {
    const source = { connectionKey: 'remote-worker', connectionId: 'worker-1' }
    registerThreadConnection(threadId, { ...source, threadId, workspaceKey: workspacePath, capabilities: {} })
    try {
      useWorkspaceProjectsStore.setState(({ projects }) => ({
        projects: [...projects, { ...projects[0], kind: 'remote', state: 'secondary', ...source }]
      }))
      installDesktopApiMock({
        appServer: { sendRequest: mainRequest },
        workspace: { attachments: {
          statLocalFile: vi.fn().mockResolvedValue({ sizeBytes: 3 }),
          readLocalFile: vi.fn().mockResolvedValue({ dataBase64: 'AQID' })
        } },
        voice: undefined
      })
      useComposerDraftStore.getState().saveDraft(chatKey, {
        text: 'send', segments: [{ type: 'text', value: 'send' }], images: [],
        files: [{ path: '/client/file.md', fileName: 'file.md', source: 'client' }]
      })
      const getQueue = renderSide([], { remote: true })
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true })
      await waitFor(() => expect(request).toHaveBeenCalledWith('turn/enqueue', expect.objectContaining({ threadId })))
      expect(request.mock.calls.map(([method]) => method)).toEqual(['fs/createDirectory', 'fs/writeFile', 'turn/enqueue'])
      const path = request.mock.calls[1][1].path
      expect(path).toContain('/workspace/.craft/attachments/')
      expect(request.mock.calls[2][1].input).toContainEqual(expect.objectContaining({ type: 'fileRef', path }))
      expect(getQueue()[0].nativeInputParts).toEqual(request.mock.calls[2][1].input)
    } finally {
      releaseThreadConnection(threadId)
    }
  })

  it('restores a rejected steer under the tab key and rolls back only its echo', async () => {
    const getQueue = renderSide([entry('waiting')])
    request.mockRejectedValueOnce(new Error('turn changed'))
    const textbox = type('keep me')
    fireEvent.click(screen.getByRole('button', { name: 'Send to current turn' }))
    await waitFor(() => expect(useComposerDraftStore.getState().getDraft(chatKey)?.text).toBe('keep me'))
    expect(request).toHaveBeenCalledWith('turn/steer', expect.objectContaining({ threadId, expectedTurnId: 'side-turn' }))
    expect(useComposerDraftStore.getState().getDraft(threadId)).toBeFalsy()
    expect(getQueue()).toEqual([entry('waiting')])
    expect(submitOverride).not.toHaveBeenCalled()
    expect(useConversationStore.getState().queuedInputs).toEqual(mainQueue)
  })

  it('edits in the tab draft and restores the original queue position without opening a nested side chat', async () => {
    const first = entry('first')
    const last = entry('last')
    const edited = entry('edited')
    const getQueue = renderSide([first, { ...entry('middle'), status: 'guidancePending' }, last])
    request.mockResolvedValueOnce({ queuedInputs: [first, last] })
      .mockResolvedValueOnce({ queuedInput: edited, queuedInputs: [first, last, edited] })
      .mockResolvedValueOnce({ queuedInputs: [first, edited, last] })
    fireEvent.click(screen.getAllByRole('button', { name: 'Queued message actions' })[1])
    expect(screen.queryByRole('menuitem', { name: 'Send in side chat' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit queued message' }))
    await screen.findByRole('button', { name: 'Queue message' })
    expect(useComposerDraftStore.getState().getDraft(chatKey)?.text).toBe('middle')
    fireEvent.keyDown(type('edited'), { key: 'Enter' })
    await waitFor(() => expect(getQueue()).toEqual([first, edited, last]))
    expect(request).toHaveBeenCalledWith('turn/enqueue', expect.objectContaining({ threadId }))
    expect(request).toHaveBeenCalledWith('turn/queue/reorder', { threadId, orderedQueuedInputIds: ['first', 'edited', 'last'] })
    expect(useComposerDraftStore.getState().getDraft(chatKey)).toBeFalsy()
    expect(useConversationStore.getState().queuedInputs).toEqual(mainQueue)
  })

  it('reorders around hidden tasks and steers, unsteers and removes on the target thread', async () => {
    const a = entry('a')
    const b = entry('b')
    const getQueue = renderSide([a, hidden, b])
    request.mockResolvedValueOnce({ queuedInputs: [b, hidden, a] })
      .mockResolvedValueOnce({ queuedInputs: [{ ...b, status: 'guidancePending', readyAfterTurnId: 'previous-turn' }, hidden, a] })
      .mockResolvedValueOnce({ queuedInputs: [b, hidden, a] })
      .mockResolvedValueOnce({ queuedInputs: [hidden, a] })
    await act(async () => { fireEvent.keyDown(screen.getAllByRole('button', { name: 'Reorder queued message' })[0], { key: 'ArrowDown' }) })
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Steer' })[0]) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Steering' })) })
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]) })
    expect(request.mock.calls).toEqual([
      ['turn/queue/reorder', { threadId, orderedQueuedInputIds: ['b', 'task', 'a'] }],
      ['turn/queue/update', { threadId, expectedTurnId: 'side-turn', queuedInputId: 'b', status: 'guidancePending' }],
      ['turn/queue/update', { threadId, expectedTurnId: 'previous-turn', queuedInputId: 'b', status: 'queued' }],
      ['turn/queue/remove', { threadId, queuedInputId: 'b' }]
    ])
    expect(getQueue()).toEqual([hidden, a])
    expect(useConversationStore.getState().queuedInputs).toEqual(mainQueue)
  })

  it('resumes a paused queue or starts one entry using the side connection', async () => {
    renderSide([entry('waiting')], { running: false, paused: true })
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    fireEvent.click(screen.getByRole('button', { name: 'Queued message actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send now' }))
    expect(request).toHaveBeenCalledWith('turn/queue/start', { threadId, queuedInputId: undefined })
    expect(request).toHaveBeenCalledWith('turn/queue/start', { threadId, queuedInputId: 'waiting' })
  })

  it('offers to clear only the stopped side queue before an idle send', async () => {
    const getQueue = renderSide([entry('waiting'), hidden], { running: false, cancelled: true })
    request.mockResolvedValueOnce({ queuedInputs: [hidden] })
    fireEvent.keyDown(type('start over'), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('button', { name: 'Clear queue' }))
    await waitFor(() => expect(submitOverride).toHaveBeenCalledWith(expect.objectContaining({ text: 'start over' })))
    expect(request.mock.calls).toEqual([['turn/queue/remove', { threadId, queuedInputId: 'waiting' }]])
    expect(getQueue()).toEqual([hidden])
    expect(useConversationStore.getState().queuedInputs).toEqual(mainQueue)
  })

  it('respects an explicitly resumed queue instead of inferring paused from the last turn', async () => {
    renderSide([entry('waiting')], { running: false, cancelled: true, paused: false })
    fireEvent.keyDown(type('new message'), { key: 'Enter' })
    await waitFor(() => expect(submitOverride).toHaveBeenCalledOnce())
    expect(request).not.toHaveBeenCalled()
  })

  it('queues during side compaction even with Ctrl+Enter', async () => {
    renderSide([], { running: false, compacting: true })
    fireEvent.keyDown(type('after compaction'), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(request).toHaveBeenCalledWith('turn/enqueue', expect.objectContaining({ threadId })))
    expect(submitOverride).not.toHaveBeenCalled()
  })
})

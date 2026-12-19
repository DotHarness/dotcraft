import { setRendererTestState } from './panelTestState'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { InputComposer } from '../components/conversation/InputComposer'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { applyThreadHistoryHead, beginThreadHistory, useThreadHistoryStore } from '../stores/threadHistoryStore'
import { useToastStore } from '../stores/toastStore'
import { useComposerDraftStore } from '../stores/composerDraftStore'
import type { ThreadGoal } from '../types/thread'
import type { ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const settingsGet = vi.fn()
const appServerSendRequest = vi.fn()
const saveImageToTemp = vi.fn()
const getPathForFile = vi.fn((file: File) => file.name === 'notes.txt' ? 'C:\\temp\\notes.txt' : '')

class ResizeObserverMock {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  writable: true,
  value: ResizeObserverMock
})

function renderWithLocale(node: JSX.Element): void {
  render(<LocaleProvider>{node}</LocaleProvider>)
}

function renderWithLocaleAndConfirm(node: JSX.Element): void {
  render(<LocaleProvider><ConfirmDialogHost />{node}</LocaleProvider>)
}

function makeGoal(threadId = 'thread-1', objective = 'Existing goal'): ThreadGoal {
  return {
    threadId,
    objective,
    status: 'active',
    tokenBudget: null,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    createdAt: 1704067200,
    updatedAt: 1704067200
  }
}

function setCaretToEnd(element: HTMLElement): void {
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(element)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
}

function renderThread(): void {
  useConnectionStore.setState({ status: 'connected', capabilities: {} })
  useThreadStore.getState().setActiveThreadId('thread-1')
  useThreadStore.getState().setActiveThread({
    id: 'thread-1', userId: 'local', workspacePath: 'X:\\fixtures\\workspace', displayName: 'Thread',
    status: 'active', originChannel: 'dotcraft-desktop', metadata: {},
    createdAt: '2026-11-24T00:00:00Z', lastActiveAt: '2026-11-24T00:00:00Z',
    configuration: { mode: 'agent' }, turns: []
  })
  renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)
}

describe('InputComposer commands and references', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    settingsGet.mockResolvedValue({ locale: 'en' })
    saveImageToTemp.mockResolvedValue({ path: 'C:\\temp\\image.png' })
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
      if (method === 'turn/start') {
        return { turn: { id: 'turn-1' } }
      }
      if (method === 'command/execute') {
        return { handled: true, expandedPrompt: 'Generate AGENTS.md' }
      }
      return {}
    })

    installDesktopApiMock({
        settings: { get: settingsGet },
        appServer: { sendRequest: appServerSendRequest, onNotification: vi.fn(() => () => undefined) },
        workspace: { saveImageToTemp, getPathForFile },
        voice: undefined
      })

    useConversationStore.getState().reset()
    useConversationStore.setState({ remoteWorkspaceActive: false })
    useConnectionStore.getState().reset()
    useThreadStore.getState().reset()
    useToastStore.setState({ toasts: [] })
    useComposerDraftStore.setState({ draftsByThread: {} })
    setRendererTestState({
      activeMainView: 'conversation',
      sidebarCollapsed: false,
      sidebarWidth: 240,
      detailPanelVisible: true,
      detailPanelWidth: 400,
      activeDetailTab: 'changes',
      selectedChangeKey: null,
      composerPrefill: null,
      pendingThreadCreation: null,
      pendingWelcomeTurn: null,
      _pendingWelcomeTimer: null
    })
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        commandManagement: true,
        skillsManagement: true
      }
    })
    useThreadStore.setState({
      threadList: [
        {
          id: 'thread-1',
          displayName: null,
          status: 'active',
          originChannel: 'appserver',
          createdAt: new Date().toISOString(),
          lastActiveAt: new Date().toISOString()
        }
      ]
    })
  })

  it('prevents duplicate send while turn/start is in flight', async () => {
    let resolveTurnStart: ((value: unknown) => void) | null = null
    appServerSendRequest.mockImplementation((method: string) => {
      if (method === 'command/list') {
        return Promise.resolve({
          commands: []
        })
      }
      if (method === 'turn/start') {
        return new Promise((resolve) => {
          resolveTurnStart = resolve
        })
      }
      return Promise.resolve({})
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('command/list', {})
    })

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/workflow:review'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      const turnStartCalls = appServerSendRequest.mock.calls.filter((call) => call[0] === 'turn/start')
      expect(turnStartCalls).toHaveLength(1)
    })

    resolveTurnStart?.({ turn: { id: 'turn-1' } })

    await waitFor(() => {
      const turnStartCalls = appServerSendRequest.mock.calls.filter((call) => call[0] === 'turn/start')
      expect(turnStartCalls).toHaveLength(1)
    })
  })

  it('executes /init through the server before starting the agent turn', async () => {
    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="/workspace/project" />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/init'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('command/execute', {
        threadId: 'thread-1',
        command: '/init',
        arguments: []
      })
      expect(appServerSendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
        threadId: 'thread-1',
        input: [{ type: 'text', text: 'Generate AGENTS.md' }]
      }))
    })
  })

  it('restores the query under the caret and replaces only that reference with Tab', async () => {
    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="fixtures" />)
    const box = screen.getByRole('textbox')
    box.focus()
    box.textContent = 'a /mem b $missing'
    setCaretToEnd(box)
    fireEvent.input(box)
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(screen.queryByRole('option')).toBeNull()

    window.getSelection()!.collapse(box.firstChild, 6)
    fireEvent.mouseUp(box)
    expect(await screen.findByRole('option')).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Escape' })
    fireEvent.keyUp(box, { key: 'Escape' })
    fireEvent(document, new Event('selectionchange'))
    expect(screen.queryByRole('listbox')).toBeNull()

    window.getSelection()!.collapse(box.firstChild, 1)
    fireEvent.keyUp(box, { key: 'Home' })
    window.getSelection()!.collapse(box.firstChild, 6)
    fireEvent.keyUp(box, { key: 'End' })
    expect(screen.getByRole('option')).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Tab' })
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(appServerSendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({
      input: [
        { type: 'text', text: 'a ' },
        { type: 'skillRef', name: 'memory' },
        { type: 'text', text: '\u00a0 b $missing' }
      ]
    })))
  })

  it('inserts skill via slash and serializes skillRef input', async () => {
    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('skills/list', {})
    })

    const textbox = screen.getByRole('textbox')
    fireEvent.focus(textbox)
    textbox.textContent = '/memory'
    setCaretToEnd(textbox)
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      const turnStartCall = appServerSendRequest.mock.calls.find((call) => call[0] === 'turn/start')
      expect(turnStartCall).toBeDefined()
      expect(turnStartCall?.[1]).toEqual(
        expect.objectContaining({
          threadId: 'thread-1',
          input: [
            { type: 'skillRef', name: 'memory' },
            { type: 'text', text: '\u00a0' }
          ]
        })
      )
    })
  })

  it('serializes dropped file attachments into fileRef parts on turn/start', async () => {
    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = 'Review this file'
    fireEvent.input(textbox)
    const surface = textbox.closest('div[style*="border-radius: 20px"]') as HTMLElement
    const note = new File(['notes'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(surface, {
      dataTransfer: {
        types: ['Files'],
        files: [note],
        items: [{
          kind: 'file',
          getAsFile: () => note,
          webkitGetAsEntry: () => ({ isDirectory: false })
        }]
      }
    })

    expect(await screen.findByText('notes.txt')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await waitFor(() => {
      const turnStartCall = appServerSendRequest.mock.calls.find((call) => call[0] === 'turn/start')
      expect(turnStartCall).toBeDefined()
      expect(turnStartCall?.[1]).toEqual(
        expect.objectContaining({
          threadId: 'thread-1',
          input: [
            { type: 'fileRef', path: 'C:\\temp\\notes.txt', displayPath: 'C:\\temp\\notes.txt' },
            { type: 'text', text: '\n\n' },
            { type: 'text', text: 'Review this file' }
          ]
        })
      )
    })
  })

  it('shows compact system action only for idle threads with history and calls manual compaction', async () => {
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        manualCompaction: true
      }
    })
    useConversationStore.setState({
      turnStatus: 'idle',
      turns: [{
        id: 'turn_001',
        threadId: 'thread-1',
        status: 'completed',
        items: [],
        startedAt: '2026-05-08T00:00:00Z',
        completedAt: '2026-05-08T00:00:01Z'
      }] as ConversationTurn[]
    })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/compact/start') {
        return {
          outcome: 'partial',
          contextUsage: {
            tokens: 100,
            contextWindow: 1000,
            autoCompactThreshold: 800,
            warningThreshold: 700,
            errorThreshold: 750,
            percentLeft: 0.9
          }
        }
      }
      return {}
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    fireEvent.focus(textbox)
    textbox.textContent = '/'
    setCaretToEnd(textbox)
    fireEvent.input(textbox)

    expect(await screen.findByText("Compact this chat's context")).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('option', { name: /Compact/i }))

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith(
        'thread/compact/start',
        { threadId: 'thread-1' },
        300_000
      )
    })
    expect(useConversationStore.getState().contextUsage?.tokens).toBe(100)
  })

  it('turns Creator on from the command menu and off from its pill without starting a turn', async () => {
    const setCreatorThread = vi.spyOn(window.api.workspace, 'setCreatorThread')
    renderThread()

    const textbox = screen.getByRole('textbox')
    fireEvent.focus(textbox)
    textbox.textContent = '/'
    setCaretToEnd(textbox)
    fireEvent.input(textbox)
    fireEvent.click(await screen.findByRole('option', { name: /Creator/u }))

    await waitFor(() => expect(setCreatorThread).toHaveBeenCalledWith('thread-1', true))
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off Creator' }))
    await waitFor(() => expect(setCreatorThread).toHaveBeenCalledWith('thread-1', false))
    expect(screen.queryByRole('button', { name: 'Turn off Creator' })).not.toBeInTheDocument()
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('turns Creator on when /creator is submitted', async () => {
    const setCreatorThread = vi.spyOn(window.api.workspace, 'setCreatorThread')
    renderThread()

    const textbox = screen.getByRole('textbox')
    fireEvent.focus(textbox)
    textbox.textContent = '/creator'
    setCaretToEnd(textbox)
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => expect(setCreatorThread).toHaveBeenCalledWith('thread-1', true))
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('keeps Creator outfit and pill active while a Creator thread is being created', () => {
    const setCreatorThread = vi.spyOn(window.api.workspace, 'setCreatorThread')
    useConnectionStore.setState({ status: 'connected', capabilities: {} })
    setRendererTestState({
      pendingThreadCreation: {
        requestId: 'pending-creator-req',
        createdAt: Date.now(),
        workspacePath: 'X:\\fixtures\\workspace',
        text: 'Build a plugin',
        inputParts: [{ type: 'text', text: 'Build a plugin' }],
        creator: true,
        threadName: 'Build a plugin',
        configuration: { mode: 'agent' }
      }
    })
    renderWithLocale(<InputComposer threadId="pending-creator-req" workspacePath="X:\\fixtures\\workspace" />)

    expect(document.querySelector('[data-faceplate="creator:hud-visor"]')).toBeInTheDocument()
    const disableButton = screen.getByRole('button', { name: 'Turn off Creator' })
    fireEvent.click(disableButton)
    expect(setCreatorThread).not.toHaveBeenCalled()
  })

  it('preserves compact usage and replaces history cursors when the post-compact header omits usage', async () => {
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        manualCompaction: true
      }
    })
    useThreadStore.setState({ activeThreadId: 'thread-1' })
    beginThreadHistory('thread-1')
    applyThreadHistoryHead('thread-1', [{ id: 'turn_001' }], 'old-turn-cursor')
    useConversationStore.setState({
      turnStatus: 'idle',
      turns: [{
        id: 'turn_001',
        threadId: 'thread-1',
        status: 'completed',
        items: [],
        startedAt: '2026-05-08T00:00:00Z',
        completedAt: '2026-05-08T00:00:01Z'
      }] as ConversationTurn[]
    })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/compact/start') {
        return {
          outcome: 'partial',
          contextUsage: {
            tokens: 100,
            contextWindow: 1000,
            autoCompactThreshold: 800,
            warningThreshold: 700,
            errorThreshold: 750,
            percentLeft: 0.9
          }
        }
      }
      if (method === 'thread/turns/list') {
        return {
          data: [{
            id: 'turn_001',
            threadId: 'thread-1',
            status: 'completed',
            items: [],
            startedAt: '2026-05-08T00:00:00Z',
            completedAt: '2026-05-08T00:00:01Z'
          }],
          nextCursor: 'new-turn-cursor'
        }
      }
      if (method === 'thread/items/list') {
        return { data: [], nextCursor: null }
      }
      if (method === 'thread/read') {
        return {
          thread: {
            id: 'thread-1',
            workspacePath: 'X:\\fixtures\\workspace',
            userId: 'local',
            displayName: null,
            status: 'active',
            originChannel: 'appserver',
            metadata: {},
            createdAt: '2026-05-08T00:00:00Z',
            lastActiveAt: '2026-05-08T00:00:02Z',
            queuedInputs: []
          }
        }
      }
      return {}
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    fireEvent.focus(textbox)
    textbox.textContent = '/'
    setCaretToEnd(textbox)
    fireEvent.input(textbox)

    fireEvent.click(await screen.findByRole('option', { name: /Compact/i }))

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith(
        'thread/read',
        { threadId: 'thread-1' }
      )
      expect(useThreadHistoryStore.getState().gaps).toEqual([
        expect.objectContaining({ followingTurnId: 'turn_001', olderCursor: 'new-turn-cursor' })
      ])
    })
    expect(useConversationStore.getState().contextUsage?.tokens).toBe(100)
  })

  it('keeps manual compaction running when the RPC request times out but maintenance is active', async () => {
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        manualCompaction: true
      }
    })
    useConversationStore.setState({
      turnStatus: 'idle',
      maintenanceKind: null,
      turns: [{
        id: 'turn_001',
        threadId: 'thread-1',
        status: 'completed',
        items: [],
        startedAt: '2026-05-08T00:00:00Z',
        completedAt: '2026-05-08T00:00:01Z'
      }] as ConversationTurn[]
    })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/compact/start') {
        useConversationStore.setState({ maintenanceKind: 'compacting' })
        throw new Error("Request 'thread/compact/start' timed out after 300000ms")
      }
      return {}
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    fireEvent.focus(textbox)
    textbox.textContent = '/'
    setCaretToEnd(textbox)
    fireEvent.input(textbox)

    fireEvent.click(await screen.findByRole('option', { name: /Compact/i }))

    await waitFor(() => {
      expect(useConversationStore.getState().maintenanceKind).toBe('compacting')
    })
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('handles /goal set locally without starting a turn', async () => {
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        threadGoals: true
      }
    })
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/goal/get') return { goal: null }
      if (method === 'thread/goal/set') return { goal: makeGoal('thread-1', 'Fix tests') }
      return {}
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/goal Fix tests'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('thread/goal/set', {
        threadId: 'thread-1',
        objective: 'Fix tests'
      })
    })
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('handles /goal pause resume and clear with goal RPCs', async () => {
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        threadGoals: true
      }
    })
    useThreadStore.getState().setThreadGoal(makeGoal('thread-1'))
    appServerSendRequest.mockImplementation(async (method: string, params: Record<string, unknown>) => {
      if (method === 'thread/goal/set') {
        return { goal: makeGoal('thread-1', params.status === 'paused' ? 'Existing goal' : 'Existing goal') }
      }
      if (method === 'thread/goal/clear') return { cleared: true }
      return {}
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/goal pause'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('thread/goal/set', {
        threadId: 'thread-1',
        status: 'paused'
      })
    })

    textbox.textContent = '/goal resume'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('thread/goal/set', {
        threadId: 'thread-1',
        status: 'active'
      })
    })

    textbox.textContent = '/goal clear'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('thread/goal/clear', { threadId: 'thread-1' })
    })
    expect(appServerSendRequest).not.toHaveBeenCalledWith('turn/start', expect.anything())
  })

  it('confirms before replacing a different active goal', async () => {
    useConnectionStore.setState({
      status: 'connected',
      capabilities: {
        threadGoals: true
      }
    })
    useThreadStore.getState().setThreadGoal(makeGoal('thread-1', 'Old goal'))
    appServerSendRequest.mockImplementation(async (method: string) => {
      if (method === 'thread/goal/set') return { goal: makeGoal('thread-1', 'New goal') }
      return {}
    })

    renderWithLocaleAndConfirm(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/goal New goal'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    fireEvent.click(await screen.findByRole('button', { name: 'Replace goal' }))

    await waitFor(() => {
      expect(appServerSendRequest).toHaveBeenCalledWith('thread/goal/set', {
        threadId: 'thread-1',
        objective: 'New goal'
      })
    })
  })

  it('steers structured messages while running so slash commands keep their leading slash', async () => {
    useConversationStore.setState({
      turnStatus: 'running',
      activeTurnId: 'turn-running'
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/workflow:review'
    fireEvent.input(textbox)
    const surface = textbox.closest('div[style*="border-radius: 20px"]') as HTMLElement
    const note = new File(['notes'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(surface, {
      dataTransfer: {
        types: ['Files'],
        files: [note],
        items: [{
          kind: 'file',
          getAsFile: () => note,
          webkitGetAsEntry: () => ({ isDirectory: false })
        }]
      }
    })

    expect(await screen.findByText('notes.txt')).toBeInTheDocument()

    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      const steerCall = appServerSendRequest.mock.calls.find((call) => call[0] === 'turn/steer')
      expect(steerCall).toBeDefined()
      expect(steerCall?.[1]).toEqual({
        threadId: 'thread-1',
        expectedTurnId: 'turn-running',
        input: [
          { type: 'fileRef', path: 'C:\\temp\\notes.txt', displayPath: 'C:\\temp\\notes.txt' },
          { type: 'text', text: '\n\n' },
          { type: 'text', text: '/workflow:review' }
        ],
        sender: undefined,
        clientUserMessageId: expect.any(String)
      })
    })
  })

  it('steers dropped images alongside text and file references while running', async () => {
    useConversationStore.setState({
      turnStatus: 'running',
      activeTurnId: 'turn-running'
    })

    renderWithLocale(<InputComposer threadId="thread-1" workspacePath="X:\\fixtures\\workspace" />)

    const surface = screen
      .getByRole('textbox')
      .closest('div[style*="border-radius: 20px"]') as HTMLElement

    const image = new File(['image-bytes'], 'diagram.png', { type: 'image/png' })
    const note = new File(['notes'], 'notes.txt', { type: 'text/plain' })

    fireEvent.drop(surface, {
      dataTransfer: {
        types: ['Files'],
        files: [image, note],
        items: [
          {
            kind: 'file',
            getAsFile: () => image,
            webkitGetAsEntry: () => ({ isDirectory: false })
          },
          {
            kind: 'file',
            getAsFile: () => note,
            webkitGetAsEntry: () => ({ isDirectory: false })
          }
        ]
      }
    })

    await waitFor(() => {
      expect(saveImageToTemp).toHaveBeenCalled()
      expect(screen.getByText('notes.txt')).toBeInTheDocument()
    })

    const textbox = screen.getByRole('textbox')
    textbox.textContent = '/workflow:review'
    fireEvent.input(textbox)
    fireEvent.keyDown(textbox, { key: 'Enter' })

    await waitFor(() => {
      const steerCall = appServerSendRequest.mock.calls.find((call) => call[0] === 'turn/steer')
      expect(steerCall).toBeDefined()
      expect(steerCall?.[1]).toEqual({
        threadId: 'thread-1',
        expectedTurnId: 'turn-running',
        input: [
          { type: 'fileRef', path: 'C:\\temp\\notes.txt', displayPath: 'C:\\temp\\notes.txt' },
          { type: 'text', text: '\n\n' },
          { type: 'text', text: '/workflow:review' },
          {
            type: 'localImage',
            path: 'C:\\temp\\image.png',
            mimeType: 'image/png',
            fileName: 'diagram.png'
          }
        ],
        sender: undefined,
        clientUserMessageId: expect.any(String)
      })
    })
  })
})

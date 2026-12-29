// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react'
import { useRef, useState } from 'react'
import type { PetProjection } from '../pet/gpu/projection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PetCommand, PetEvent, PetSnapshot } from '../../shared/desktopPet'
import { useDesktopPet } from '../components/desktopPet/useDesktopPet'
import { usePetEditorBridge } from '../components/desktopPet/editorBridge'
import { PET_ADOPTION_GRACE_MS, endPetSource } from '../components/desktopPet/desktopPetSource'
import { useConversationStore, type PendingApproval } from '../stores/conversationStore'
import type { ConversationTurn } from '../types/conversation'
import { approvalRequestKey } from '../utils/approvalRequest'
import { submitApprovalDecision } from '../utils/submitApprovalDecision'
import { useVoiceStore } from '../voice/voiceStore'

vi.mock('../utils/submitApprovalDecision', () => ({ submitApprovalDecision: vi.fn(async () => {}) }))

interface EditorSpy { text: string; enabled: boolean; submit: ReturnType<typeof vi.fn>; voiceOrigin?: string }
function editorSpy(enabled = true): EditorSpy { return { text: '', enabled, submit: vi.fn() } }
const approval: PendingApproval = {
  bridgeId: 'b1', threadId: 't1', turnId: 'turn-1', requestId: 'r1', locallySubmittedDecision: null,
  itemId: 'i1', approvalType: 'shell', operation: 'run', target: 'npm test', reason: ''
}

function Editor({ spy }: { spy: EditorSpy }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  usePetEditorBridge(ref, { getText: () => spy.text, setText: value => { spy.text = value }, submit: spy.submit, enabled: spy.enabled, voiceOrigin: spy.voiceOrigin })
  return <div ref={ref} className="rich-input-area" />
}

interface HarnessProps { surface?: 'chat' | 'approval' | 'decision'; editor?: EditorSpy; name?: string; threadId?: string | null }
function Harness({ surface = 'chat', editor, name = 'robot', threadId = 't1' }: HarnessProps): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [, project] = useState<PetProjection>()
  const putOnDesktop = useDesktopPet(root, true, surface, { threadId, mascotName: name, project })
  return <div ref={root} data-testid="root">
    <button data-testid="put" onClick={() => putOnDesktop?.()} />
    <div className="composer-mascot-stage" data-testid="stage"><span className="composer-mascot-jelly" data-testid="mascot" /></div>
    {editor && <Editor spy={editor} />}
  </div>
}
// Distinct component types so a rerender replaces the whole subtree in one commit.
function Welcome(props: HarnessProps): JSX.Element { return <Harness {...props} /> }
function Thread(props: HarnessProps): JSX.Element { return <Harness {...props} /> }

const initialConversation = useConversationStore.getState()
const initialVoice = useVoiceStore.getState()
function runningTurn(id = 'turn-1'): ConversationTurn {
  return { id, threadId: 't1', status: 'running', items: [], startedAt: '2026-01-01T00:00:00Z' }
}

describe('desktop pet source handoff', () => {
  const originalApi = window.api
  let emit: (event: PetEvent) => void
  const command = vi.fn(async (_command: PetCommand) => {})
  const sent = (type: PetCommand['type']): PetCommand[] =>
    command.mock.calls.map(([value]) => value).filter(value => value.type === type)
  // The detach command carries the first snapshot; later ones travel as snapshot commands.
  const lastSnapshot = (): PetSnapshot => {
    const carriers = command.mock.calls.map(([value]) => value)
      .filter((value): value is Extract<PetCommand, { type: 'snapshot' | 'detach' }> => value.type === 'snapshot' || value.type === 'detach')
    return carriers[carriers.length - 1].snapshot
  }

  beforeEach(() => {
    vi.useFakeTimers()
    command.mockClear()
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 300 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 })
    window.api = { desktopPet: { command, onEvent: callback => { emit = callback; return () => {} } } } as typeof window.api
  })

  afterEach(() => {
    endPetSource(false)
    useConversationStore.setState(initialConversation, true)
    useVoiceStore.setState(initialVoice, true)
    vi.unstubAllGlobals()
    window.api = originalApi
    document.documentElement.removeAttribute('data-desktop-pet-detached')
  })

  function seat(view: ReturnType<typeof render>): { root: HTMLElement; mascot: HTMLElement; releasePointerCapture: ReturnType<typeof vi.fn> } {
    const root = view.getByTestId('root')
    const mascot = view.getByTestId('mascot')
    const releasePointerCapture = vi.fn()
    Object.assign(root, { setPointerCapture: vi.fn(), hasPointerCapture: vi.fn(() => true), releasePointerCapture })
    mascot.getBoundingClientRect = () => ({ x: 100, y: 100, width: 44, height: 44, top: 100, right: 144, bottom: 144, left: 100, toJSON: () => ({}) })
    return { root, mascot, releasePointerCapture }
  }

  function grab(view: ReturnType<typeof render>): HTMLElement {
    const { root, mascot } = seat(view)
    fireEvent.pointerDown(mascot, { button: 0, pointerId: 7, clientX: 122, clientY: 122 })
    return root
  }

  function detachFrom(view: ReturnType<typeof render>): { root: HTMLElement; mascot: HTMLElement; releasePointerCapture: ReturnType<typeof vi.fn> } {
    const { root, mascot, releasePointerCapture } = seat(view)
    fireEvent.pointerDown(mascot, { button: 0, pointerId: 7, clientX: 122, clientY: 122 })
    fireEvent.pointerMove(root, { pointerId: 7, clientX: 292, clientY: 122 })
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ type: 'detach', pointerHeld: true }))
    expect(root).toHaveAttribute('data-pet-owner')
    expect(mascot.style.translate).not.toBe('')
    expect(view.getByTestId('stage').style.position).toBe('fixed')
    act(() => emit({ type: 'ownership', detached: true }))
    return { root, mascot, releasePointerCapture }
  }

  it('leaves a tap on the character alone so its own click still reaches it', () => {
    const view = render(<Welcome />)
    const mascot = view.getByTestId('mascot')
    const setPointerCapture = vi.fn()
    Object.assign(view.getByTestId('root'), {
      setPointerCapture, hasPointerCapture: vi.fn(() => false), releasePointerCapture: vi.fn()
    })

    fireEvent.pointerDown(mascot, { button: 0, pointerId: 7, clientX: 122, clientY: 122 })
    fireEvent.pointerMove(mascot, { pointerId: 7, clientX: 124, clientY: 122 })
    // Capturing retargets the click to the root, so a press that has not become a drag must not.
    expect(setPointerCapture).not.toHaveBeenCalled()

    fireEvent.pointerUp(mascot, { pointerId: 7, clientX: 124, clientY: 122 })
    expect(mascot.style.translate).toBe('')
    expect(fireEvent.click(mascot)).toBe(true)

    fireEvent.pointerDown(mascot, { button: 0, pointerId: 8, clientX: 122, clientY: 122 })
    fireEvent.pointerMove(mascot, { pointerId: 8, clientX: 160, clientY: 122 })
    expect(setPointerCapture).toHaveBeenCalledWith(8)
  })

  it('never lets go at the bottom edge beside the composer', () => {
    const view = render(<Welcome />)
    const root = grab(view)
    fireEvent.pointerMove(root, { pointerId: 7, clientX: 122, clientY: 296 })
    expect(root).toHaveAttribute('data-pet-drag', 'dragging')
    fireEvent.pointerUp(root, { pointerId: 7, clientX: 122, clientY: 296 })
    expect(sent('detach')).toHaveLength(0)
  })

  it('lets go on release near the top edge', () => {
    const view = render(<Welcome />)
    const root = grab(view)
    fireEvent.pointerMove(root, { pointerId: 7, clientX: 122, clientY: 40 })
    expect(root).toHaveAttribute('data-pet-drag', 'armed')
    expect(sent('detach')).toHaveLength(0)
    fireEvent.pointerUp(root, { pointerId: 7, clientX: 122, clientY: 40 })
    expect(sent('detach')).toEqual([expect.objectContaining({ pointerHeld: false, point: { x: 122, y: 40 } })])
  })

  it('puts the mascot on the desktop from its seat', () => {
    const view = render(<Welcome />)
    seat(view)
    fireEvent.click(view.getByTestId('put'))
    expect(sent('detach')).toEqual([expect.objectContaining({ pointerHeld: false, point: { x: 122, y: 122 } })])
  })

  it('releases the source pointer and visual state when handoff recovery arrives', () => {
    const view = render(<Welcome />)
    const { root, mascot, releasePointerCapture } = detachFrom(view)

    act(() => emit({ type: 'ownership', detached: false }))

    expect(releasePointerCapture).toHaveBeenCalledWith(7)
    expect(root).not.toHaveAttribute('data-pet-owner')
    expect(root).not.toHaveAttribute('data-pet-drag')
    expect(mascot.style.translate).toBe('')
    expect(view.getByTestId('stage').style.position).toBe('')
    expect(document.documentElement).not.toHaveAttribute('data-desktop-pet-detached')
  })

  it('keeps the live character attached through the cross-fade until the overlay closes', () => {
    const view = render(<Welcome />)
    const { releasePointerCapture } = detachFrom(view)
    act(() => emit({ type: 'return-seat' }))
    act(() => emit({ type: 'ownership', detached: false, handoff: { at: Date.now(), duration: 160 } }))
    expect(releasePointerCapture).not.toHaveBeenCalled()
    act(() => emit({ type: 'ownership', detached: false }))
    expect(releasePointerCapture).toHaveBeenCalledWith(7)
  })

  it('hands the companion to the composer that replaces the source instead of returning it', () => {
    const welcome = editorSpy()
    const thread = editorSpy()
    const view = render(<Welcome editor={welcome} threadId={null} />)
    detachFrom(view)
    command.mockClear()

    act(() => { useConversationStore.setState({ turnStatus: 'running', activeTurnId: 'turn-1', turns: [runningTurn()] }) })
    act(() => { view.rerender(<Thread editor={thread} name="thread-bot" />) })

    expect(view.getByTestId('root')).toHaveAttribute('data-pet-owner')
    expect(document.documentElement).toHaveAttribute('data-desktop-pet-detached')
    act(() => { vi.advanceTimersByTime(PET_ADOPTION_GRACE_MS * 2) })
    expect(sent('return')).toHaveLength(0)

    act(() => emit({ type: 'edit', text: 'hello', submit: true, revision: 3 }))
    act(() => { vi.advanceTimersByTime(0) })
    expect(thread.text).toBe('hello')
    expect(thread.submit).toHaveBeenCalledTimes(1)
    expect(welcome.submit).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(250) })
    expect(lastSnapshot()).toMatchObject({
      editRevision: 3, name: 'thread-bot', activity: 'working', text: 'hello', canChat: true, busy: false, followUpMode: 'steer',
      status: { status: 'running', line: 'Thinking', turnId: 'turn-1', canStop: true }
    })
  })

  it('publishes status changes from the stores as they happen', () => {
    const view = render(<Welcome editor={editorSpy()} />)
    detachFrom(view)
    expect(lastSnapshot().status).toMatchObject({ status: 'idle' })
    command.mockClear()

    act(() => { useConversationStore.setState({ turnStatus: 'running', activeTurnId: 'turn-1', turns: [runningTurn()] }) })
    expect(sent('snapshot')).toHaveLength(0)
    act(() => { vi.advanceTimersByTime(120) })
    expect(sent('snapshot')).toHaveLength(1)
    expect(lastSnapshot()).toMatchObject({ activity: 'working', status: { status: 'running', canStop: true } })

    act(() => { vi.advanceTimersByTime(1000) })
    expect(sent('snapshot')).toHaveLength(1)

    act(() => { useConversationStore.setState({ interruptingTurnId: 'turn-1' }) })
    act(() => { vi.advanceTimersByTime(120) })
    expect(lastSnapshot().status).toMatchObject({ status: 'running', canStop: false, stopping: true })

    act(() => {
      useConversationStore.setState({
        turnStatus: 'idle', activeTurnId: null,
        turns: [{ ...runningTurn(), status: 'completed', items: [{ id: 'm', type: 'agentMessage', status: 'completed', text: 'All done here.', createdAt: '2026-01-01T00:00:01Z' }] }]
      })
    })
    act(() => { vi.advanceTimersByTime(120) })
    expect(lastSnapshot()).toMatchObject({ activity: 'done', followUpMode: 'queue', status: { status: 'review', line: 'All done here', lineTone: 'success' } })
    expect(lastSnapshot().status).not.toHaveProperty('stopping')
  })

  it('publishes the source composer dictation state and relays voice actions to it', () => {
    const startRecording = vi.fn(async () => {})
    const stopRecording = vi.fn(async () => {})
    useVoiceStore.setState({ snapshot: { ...initialVoice.snapshot, cloud: { providers: [{ id: 'chatgpt', name: 'ChatGPT', chatGpt: true }], selectedId: 'chatgpt' } }, startRecording, stopRecording })
    const view = render(<Welcome editor={{ ...editorSpy(), voiceOrigin: 'welcome-composer:p' }} />)
    detachFrom(view)
    expect(lastSnapshot().voice).toBe('idle')

    act(() => emit({ type: 'voice', action: 'start' }))
    expect(startRecording).toHaveBeenCalledWith('welcome-composer:p')

    act(() => { useVoiceStore.setState({ recording: { threadId: 'welcome-composer:p', startedAt: 0, elapsedMs: 0, level: 0 } }) })
    expect(lastSnapshot().voice).toBe('recording')
    act(() => emit({ type: 'voice', action: 'stop' }))
    expect(stopRecording).toHaveBeenCalledWith('insert')

    act(() => { useVoiceStore.setState({ recording: { threadId: 'thread-2', startedAt: 0, elapsedMs: 0, level: 0 } }) })
    expect(lastSnapshot().voice).toBeUndefined()
  })

  it('returns the companion when no composer takes the seat', () => {
    const view = render(<Welcome editor={editorSpy()} />)
    detachFrom(view)
    command.mockClear()

    view.unmount()

    expect(sent('return')).toHaveLength(0)
    act(() => { vi.advanceTimersByTime(PET_ADOPTION_GRACE_MS) })
    expect(sent('return')).toHaveLength(1)
    act(() => { vi.advanceTimersByTime(PET_ADOPTION_GRACE_MS * 3) })
    expect(sent('return')).toHaveLength(1)
  })

  it('returns immediately when a decision surface replaces the source', () => {
    const view = render(<Welcome editor={editorSpy()} />)
    detachFrom(view)
    command.mockClear()

    act(() => { view.rerender(<Thread surface="decision" />) })

    expect(sent('return')).toHaveLength(1)
    expect(view.getByTestId('root')).not.toHaveAttribute('data-pet-owner')
  })

  it('lets an approval composer keep the companion and relays its decision to the live approval', () => {
    const view = render(<Welcome editor={editorSpy()} />)
    detachFrom(view)
    command.mockClear()
    act(() => { useConversationStore.setState({ turnStatus: 'waitingApproval', pendingApproval: approval, turns: [{ ...runningTurn(), status: 'waitingApproval' }] }) })

    act(() => { view.rerender(<Thread surface="approval" />) })

    act(() => { vi.advanceTimersByTime(PET_ADOPTION_GRACE_MS * 2) })
    expect(sent('return')).toHaveLength(0)
    expect(view.getByTestId('root')).toHaveAttribute('data-pet-owner')
    expect(lastSnapshot()).toMatchObject({ canChat: false, status: { status: 'waiting', decision: { id: approvalRequestKey(approval) } } })

    act(() => emit({ type: 'decision', id: 'tool:other', value: 'accept' }))
    act(() => emit({ type: 'decision', id: approvalRequestKey(approval), value: 'not-an-option' }))
    expect(submitApprovalDecision).not.toHaveBeenCalled()
    act(() => emit({ type: 'decision', id: approvalRequestKey(approval), value: 'accept' }))
    expect(submitApprovalDecision).toHaveBeenCalledWith(approval, 'accept')
  })

  it('survives a remount of the same composer without returning', () => {
    const view = render(<Welcome key="a" editor={editorSpy()} />)
    detachFrom(view)
    command.mockClear()

    act(() => { view.rerender(<Welcome key="b" editor={editorSpy()} />) })
    act(() => { vi.advanceTimersByTime(PET_ADOPTION_GRACE_MS * 2) })

    expect(sent('return')).toHaveLength(0)
    expect(view.getByTestId('root')).toHaveAttribute('data-pet-owner')
  })

  it('keeps the companion out while the source editor is momentarily disabled', () => {
    const editor = editorSpy(false)
    const view = render(<Welcome editor={editor} />)
    detachFrom(view)
    command.mockClear()

    act(() => emit({ type: 'edit', text: 'typed', submit: true, revision: 1 }))
    act(() => { vi.advanceTimersByTime(250) })

    expect(sent('return')).toHaveLength(0)
    expect(editor.text).toBe('typed')
    expect(editor.submit).not.toHaveBeenCalled()
    expect(lastSnapshot()).toMatchObject({ canChat: true, busy: true, editRevision: 1 })
  })
})

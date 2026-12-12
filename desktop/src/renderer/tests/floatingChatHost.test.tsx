import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ThreePanel } from '../components/layout/ThreePanel'
import { BROWSER_GUEST_POINTER_DOWN_EVENT } from '../components/layout/FloatingChatHost'
import { FLOATING_DETAIL_HEADER_SAFE_TOP, FLOATING_EDGE_INSET } from '../components/layout/floatingChatGeometry'
import { useFloatingChatContext } from '../contexts/FloatingChatContext'
import { useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useFloatingChatStore } from '../stores/floatingChatStore'
import { useThreadStore } from '../stores/threadStore'
import { openThreadState } from '../stores/threadState'
import { installDesktopApiMock } from './desktopApiMock'
import { setRendererTestState } from './panelTestState'

function ProbeConversation({ onMount }: { onMount: () => void }) {
  const mounted = useRef(false)
  if (!mounted.current) {
    mounted.current = true
    onMount()
  }
  const fc = useFloatingChatContext()
  return (
    <div data-testid="probe-conversation" data-floating={String(fc.active)} data-compact={String(fc.isCompact)}>
      <textarea aria-label="Mock composer" />
    </div>
  )
}

describe('FloatingChatHost integration in ThreePanel', () => {
  beforeEach(() => {
    installDesktopApiMock({ platform: 'win32', window: { toggleMaximize: vi.fn().mockResolvedValue(false) } })
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 900 })
    useDetailPanelStore.getState().reset()
    useThreadStore.getState().reset()
    useFloatingChatStore.getState().reset()
    useConversationStore.getState().reset()
    openThreadState('thread-1')
    useThreadStore.setState({
      activeThreadId: 'thread-1',
      activeThread: { id: 'thread-1', displayName: 'Checkout fix', status: 'active' } as never
    })
    useConversationStore.setState({ turnStatus: 'idle', turns: [], pendingApproval: null } as never)
    setRendererTestState({
      activeMainView: 'conversation',
      detailPanelPreferredVisible: true,
      detailPanelVisible: true,
      detailPanelFullView: false,
      responsiveLayout: 'full',
      activeDetailTab: { kind: 'system', id: 'changes' },
      openSystemTabs: ['changes'],
      lastActiveSystemTab: 'changes'
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('keeps a single conversation instance mounted across split view and full view', () => {
    const onMount = vi.fn()
    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<ProbeConversation onMount={onMount} />}
        detail={<div data-testid="detail-surface">Detail</div>}
      />
    )

    expect(onMount).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('probe-conversation').dataset.floating).toBe('false')

    act(() => { setRendererTestState({ detailPanelFullView: true }) })
    expect(onMount).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('probe-conversation').dataset.floating).toBe('true')
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('compact')

    fireEvent.focus(screen.getByLabelText('Mock composer'))
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('expanded')

    fireEvent(window, new CustomEvent(BROWSER_GUEST_POINTER_DOWN_EVENT))
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('compact')

    act(() => { setRendererTestState({ detailPanelFullView: false }) })
    expect(onMount).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('probe-conversation').dataset.floating).toBe('false')
  })

  it('minimizes, restores, exits full view, and locks open on pending approval', () => {
    setRendererTestState({ detailPanelFullView: true })
    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<ProbeConversation onMount={() => {}} />}
        detail={<div data-testid="detail-surface">Detail</div>}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Minimize chat' }))
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('minimized')

    fireEvent.click(screen.getByTestId('floating-chat-restore-btn'))
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('expanded')

    act(() => {
      useConversationStore.setState({
        pendingApproval: { requestId: 'req-1', itemId: 'item-1', source: 'tool' } as never
      } as never)
    })
    expect(screen.getByTestId('conversation-column').dataset.approvalLocked).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerDown(screen.getByTestId('detail-surface'))
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('expanded')

    act(() => {
      useConversationStore.setState({ pendingApproval: null } as never)
    })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByTestId('conversation-column').dataset.mode).toBe('compact')

    const headerButtons = screen.getByTestId('floating-chat-header').querySelectorAll('button')
    expect(headerButtons).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Expand floating chat' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Minimize chat' })).toBeTruthy()

    const frame = screen.getByTestId('conversation-column')
    const parent = frame.parentElement!
    vi.spyOn(parent, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, x: 0, y: 0, toJSON: () => ({})
    })
    const header = screen.getByTestId('floating-chat-header')
    fireEvent.pointerDown(header, { button: 0, clientX: 900, clientY: 500 })
    fireEvent.pointerMove(window, { clientX: 1410, clientY: 450 })
    fireEvent.pointerUp(window, { clientX: 1410, clientY: 450 })
    expect(useDetailPanelStore.getState().getCurrentPanel().detailPanelFullView).toBe(false)
  })

  it('anchors the floating frame directly to its dock edges for zero-drift expansion', () => {
    setRendererTestState({ detailPanelFullView: true })
    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<ProbeConversation onMount={() => {}} />}
        detail={<div>Detail</div>}
      />
    )

    const frame = screen.getByTestId('conversation-column')
    expect(frame.style.right).toBe(`${FLOATING_EDGE_INSET}px`)
    expect(frame.style.bottom).toBe(`${FLOATING_EDGE_INSET}px`)
    expect(frame.style.top).toBe('auto')
    expect(frame.dataset.hasAbove).toBe('false')

    act(() => { useFloatingChatStore.getState().setDockPosition('top-left') })
    expect(frame.style.left).toBe(`${FLOATING_EDGE_INSET}px`)
    expect(frame.style.top).toBe(`${FLOATING_DETAIL_HEADER_SAFE_TOP + FLOATING_EDGE_INSET}px`)
    expect(frame.style.bottom).toBe('auto')
  })

  it('auto-hides floating chat when a sideChat viewer tab is active in full view', () => {
    const tabId = useDetailPanelStore.getState().openSideChat({
      threadId: 'thread-1',
      sideChatKey: 'sc-1',
      label: 'Side chat'
    })
    setRendererTestState({
      detailPanelFullView: true,
      activeDetailTab: { kind: 'viewer', id: tabId }
    })

    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<ProbeConversation onMount={() => {}} />}
        detail={<div>Detail</div>}
      />
    )

    expect(screen.getByTestId('probe-conversation').dataset.floating).toBe('false')
  })
})

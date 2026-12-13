import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ThreePanel, resolveDetailPanelWidth } from '../components/layout/ThreePanel'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useThreadStore } from '../stores/threadStore'
import { DETAIL_DEFAULT_WIDTH_RATIO, DETAIL_MIN_WIDTH } from '../stores/uiStore'
import { installDesktopApiMock } from './desktopApiMock'
import { setRendererTestState } from './panelTestState'

describe('resolveDetailPanelWidth', () => {
  it.each([
    ['keeps the preferred width at a common full-screen width', 600, DETAIL_DEFAULT_WIDTH_RATIO, 1676, true, 600],
    ['scales the default width when the layout is windowed', 600, DETAIL_DEFAULT_WIDTH_RATIO, 1156, true, 414],
    ['caps the width to preserve the conversation minimum width', 900, 900 / 1156, 1156, true, 756],
    ['preserves a user preference below the cap', 360, 360 / 1156, 1156, true, 360],
    ['never shrinks below the detail panel minimum width', 600, DETAIL_DEFAULT_WIDTH_RATIO, 500, true, DETAIL_MIN_WIDTH],
    ['uses the fallback width before the main surface is measured', 600, DETAIL_DEFAULT_WIDTH_RATIO, null, true, 600],
    ['returns zero while the panel is hidden', 600, DETAIL_DEFAULT_WIDTH_RATIO, 1156, false, 0]
  ] as const)('%s', (_name, preferred, ratio, available, visible, expected) => {
    expect(resolveDetailPanelWidth(preferred, ratio, available, visible)).toBe(expected)
  })
})

describe('ThreePanel detail divider alignment and hover glow', () => {
  beforeEach(() => {
    installDesktopApiMock({ platform: 'win32' })
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1916 })
    useDetailPanelStore.getState().reset()
    useThreadStore.getState().reset()
    useThreadStore.setState({ activeThreadId: 'thread-1' })
    setRendererTestState({
      activeMainView: 'conversation',
      sidebarPreferredCollapsed: false,
      sidebarCollapsed: false,
      detailPanelPreferredVisible: true,
      detailPanelVisible: true,
      detailPanelFullView: false,
      detailPanelWidth: 600,
      detailPanelWidthRatio: DETAIL_DEFAULT_WIDTH_RATIO,
      responsiveLayout: 'full',
      activeDetailTab: { kind: 'system', id: 'changes' },
      openSystemTabs: ['changes'],
      lastActiveSystemTab: 'changes'
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('insets detail content by 1px for the divider in split view and lights up on hover', () => {
    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<div>Conversation</div>}
        detail={<div>Detail</div>}
      />
    )

    const clip = screen.getByTestId('detail-panel-content-clip')
    expect(clip.style.left).toBe('1px')

    const glow = screen.getByTestId('detail-divider-glow')
    expect(glow.style.opacity).toBe('0')

    const separators = screen.getAllByRole('separator')
    const detailHandle = separators[separators.length - 1]!
    fireEvent.pointerEnter(detailHandle)
    expect(glow.style.opacity).toBe('1')

    fireEvent.pointerLeave(detailHandle)
    expect(glow.style.opacity).toBe('0')
  })

  it('removes the 1px inset when the detail panel enters full view', () => {
    setRendererTestState({ detailPanelFullView: true })

    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<div>Conversation</div>}
        detail={<div>Detail</div>}
      />
    )

    expect(screen.getByTestId('detail-panel-content-clip').style.left).toBe('0px')
  })

  it('reuses the same toggle button element across detail panel open, close, and full view', () => {
    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<div>Conversation</div>}
        detail={<div>Detail</div>}
      />
    )

    const slot = screen.getByTestId('detail-panel-header-controls')
    const [fullViewButton, toggleButton] = within(slot).getAllByRole('button')
    expect(toggleButton).toBeDefined()

    fireEvent.click(fullViewButton!)
    expect(useDetailPanelStore.getState().getCurrentPanel().detailPanelFullView).toBe(true)

    fireEvent.click(toggleButton!)
    expect(useDetailPanelStore.getState().getCurrentPanel().detailPanelPreferredVisible).toBe(false)
    expect(within(slot).getAllByRole('button')).toEqual([toggleButton])

    fireEvent.click(toggleButton!)
    expect(useDetailPanelStore.getState().getCurrentPanel().detailPanelPreferredVisible).toBe(true)
    expect(within(slot).getAllByRole('button')[1]).toBe(toggleButton)
  })

  it('limits detail panel controls to supported layouts, views, and surfaces', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1100 })
    setRendererTestState({
      responsiveLayout: 'no-detail',
      openSystemTabs: ['sources'],
      activeDetailTab: { kind: 'system', id: 'sources' }
    })

    const { rerender } = render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<div>Conversation</div>}
        detail={<div>Detail</div>}
      />
    )
    expect(within(screen.getByTestId('detail-panel-header-controls')).getAllByRole('button')).toHaveLength(1)

    act(() => {
      setRendererTestState({
        responsiveLayout: 'no-detail',
        openSystemTabs: ['changes'],
        activeDetailTab: { kind: 'system', id: 'changes' }
      })
    })
    expect(screen.queryByTestId('detail-panel-header-controls')).toBeNull()

    act(() => {
      setRendererTestState({ responsiveLayout: 'full', activeMainView: 'agents' })
    })
    expect(screen.queryByTestId('detail-panel-header-controls')).toBeNull()

    act(() => {
      setRendererTestState({ responsiveLayout: 'full', activeMainView: 'conversation' })
    })
    rerender(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<div>Conversation</div>}
        detail={null}
      />
    )
    expect(screen.queryByTestId('detail-panel-header-controls')).toBeNull()
  })
})

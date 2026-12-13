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

describe('ThreePanel tab controls', () => {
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

  it('keeps the toggle mounted and updates the tab surface immediately across full view, hide, and show', () => {
    render(
      <ThreePanel
        sidebar={<div>Sidebar</div>}
        conversation={<div>Conversation</div>}
        detail={<div role="tabpanel" />}
      />
    )

    const controls = within(screen.getByTestId('detail-panel-header-controls'))
    const toggle = controls.getByRole('button', { pressed: true })
    fireEvent.click(controls.getByRole('button', { name: 'Enter full view' }))
    expect(useDetailPanelStore.getState().getCurrentPanel().detailPanelFullView).toBe(true)

    fireEvent.click(toggle)
    expect(controls.getByRole('button', { pressed: false })).toBe(toggle)
    expect(screen.queryByRole('tabpanel', { hidden: true })).toBeNull()

    fireEvent.click(toggle)
    expect(controls.getByRole('button', { pressed: true })).toBe(toggle)
    expect(screen.getByRole('tabpanel')).toBeInTheDocument()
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

import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScheduledSection } from '../components/conversation/summary/ScheduledSection'
import { disposeSummaryFeeds, useSummaryState } from '../components/conversation/summary/store'
import type { SummaryServices } from '../components/conversation/summary/summaryServices'
import { ConfirmDialogHost } from '../components/ui/ConfirmDialog'
import { LocaleProvider } from '../contexts/LocaleContext'
import { resetTooltipWarmupForTests } from '../components/ui/tooltipWarmup'

const AUTOMATION = {
  id: 'auto-1',
  name: 'Check release pipeline',
  prompt: 'Inspect build status',
  status: 'active',
  executionMode: 'thread',
  targetThreadId: 'thread-1',
  workspaceMode: 'project',
  agentProfileId: null,
  approvalPolicy: 'workspaceScope',
  notificationPolicy: 'important',
  schedule: { kind: 'every', everyMs: 1_800_000 },
  createdAt: '2026-12-18T00:00:00Z',
  updatedAt: '2026-12-18T00:00:00Z',
  nextRunAt: '2026-12-19T08:30:00Z',
  version: 2
}

function createServices(requestImpl: (method: string, params: unknown) => Promise<unknown>): {
  services: SummaryServices
  openAutomation: ReturnType<typeof vi.fn>
  showError: ReturnType<typeof vi.fn>
} {
  const openAutomation = vi.fn()
  const showError = vi.fn()
  const services = {
    appServer: {
      connectionKey: () => 'local',
      onConnectionChange: () => () => {},
      request: vi.fn((method: string, params: unknown) => requestImpl(method, params)),
      onNotification: () => () => {}
    },
    subagents: {
      list: () => [],
      onChange: () => () => {}
    },
    navigation: {
      openDetailPanel: vi.fn(),
      openFile: vi.fn(),
      openExternal: vi.fn(),
      openSkill: vi.fn(),
      openMemory: vi.fn(),
      openAutomation,
      revealToolCall: vi.fn()
    },
    ui: { showError }
  } as unknown as SummaryServices
  return { services, openAutomation, showError }
}

function Harness({ services }: { services: SummaryServices }) {
  const state = useSummaryState(services, 'thread-1')
  if (!state?.ready) return null
  return <ScheduledSection services={services} threadId="thread-1" automations={state.automations} />
}

describe('ScheduledSection', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T06:00:00Z'))
    disposeSummaryFeeds()
    resetTooltipWarmupForTests()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { initialLocale: 'en' }
    })
  })

  afterEach(() => {
    disposeSummaryFeeds()
    vi.useRealTimers()
  })

  it('shows compact schedule meta, custom tooltip with next run, and no native title attribute', async () => {
    const { services, openAutomation } = createServices(async (method) => {
      if (method === 'automation/list') return { automations: [AUTOMATION] }
      if (method === 'thread/turns/list') return { data: [] }
      if (method === 'thread/read') return { thread: { id: 'thread-1' } }
      if (method === 'command/list') return { sessions: [] }
      if (method === 'workflow/run/list') return { runs: [] }
      if (method === 'backgroundTask/list') return { tasks: [] }
      return {}
    })

    await act(async () => {
      render(
        <LocaleProvider loadSettings={false}>
          <Harness services={services} />
          <ConfirmDialogHost />
        </LocaleProvider>
      )
      await Promise.resolve()
    })

    const rowButton = screen.getByRole('button', { name: /Check release pipeline/ })
    expect(rowButton).not.toHaveAttribute('title')
    expect(rowButton).toHaveTextContent('Every 30 min')

    fireEvent.mouseEnter(rowButton.parentElement!)
    act(() => { vi.advanceTimersByTime(600) })

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent('Check release pipeline')
    expect(tooltip).toHaveTextContent(/Next run:/i)

    fireEvent.click(rowButton)
    expect(openAutomation).toHaveBeenCalledWith('auto-1', 'Check release pipeline')
  })

  it('supports Run now, Pause, and Delete from the row context menu', async () => {
    const requests: Array<{ method: string; params: unknown }> = []
    const { services } = createServices(async (method, params) => {
      requests.push({ method, params })
      if (method === 'automation/list') return { automations: [AUTOMATION] }
      if (method === 'automation/run') return { run: { id: 'run-1' } }
      if (method === 'automation/update') {
        return { automation: { ...AUTOMATION, status: 'paused', nextRunAt: null, version: 3 } }
      }
      if (method === 'automation/delete') return { ok: true }
      if (method === 'thread/turns/list') return { data: [] }
      if (method === 'thread/read') return { thread: { id: 'thread-1' } }
      if (method === 'command/list') return { sessions: [] }
      if (method === 'workflow/run/list') return { runs: [] }
      if (method === 'backgroundTask/list') return { tasks: [] }
      return {}
    })

    await act(async () => {
      render(
        <LocaleProvider loadSettings={false}>
          <Harness services={services} />
          <ConfirmDialogHost />
        </LocaleProvider>
      )
      await Promise.resolve()
    })

    const rowButton = screen.getByRole('button', { name: /Check release pipeline/ })
    fireEvent.contextMenu(rowButton, { clientX: 100, clientY: 100 })
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Run now' }))
      await Promise.resolve()
    })
    expect(requests.some((entry) => entry.method === 'automation/run')).toBe(true)

    fireEvent.contextMenu(rowButton, { clientX: 100, clientY: 100 })
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Pause' }))
      await Promise.resolve()
    })
    expect(requests.some((entry) => entry.method === 'automation/update')).toBe(true)
    expect(screen.getByRole('button', { name: /Check release pipeline/ })).toHaveTextContent('Paused')

    fireEvent.contextMenu(screen.getByRole('button', { name: /Check release pipeline/ }), { clientX: 100, clientY: 100 })
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      await Promise.resolve()
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
      await Promise.resolve()
    })
    expect(requests.some((entry) => entry.method === 'automation/delete')).toBe(true)
    expect(screen.queryByRole('button', { name: /Check release pipeline/ })).not.toBeInTheDocument()
  })
})

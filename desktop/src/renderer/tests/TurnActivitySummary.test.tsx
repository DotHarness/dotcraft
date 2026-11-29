import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { TurnActivitySummary } from '../components/conversation/TurnActivitySummary'
import { TaskWakeLine } from '../components/conversation/ResponseLeadingTurn'
import { clearDesktopPluginBackgroundTaskPresenters, registerDesktopPluginBackgroundTaskPresenter } from '../plugins/desktopPluginBackgroundTasks'
import { useTurnActivityDisclosureStore } from '../stores/turnActivityDisclosureStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { useToolCallRevealStore } from '../stores/toolCallRevealStore'

function summary(threadId: string, turnId = 'turn') {
  return <LocaleProvider loadSettings={false}>
    <TurnActivitySummary threadId={threadId} turnId={turnId} status="worked" collapsible>
      {() => <button type="button">Process action</button>}
    </TurnActivitySummary>
  </LocaleProvider>
}

beforeEach(() => {
  useTurnActivityDisclosureStore.setState({ expanded: new Map() })
  useWorkspaceProjectsStore.setState({ foregroundProjectId: 'workspace-a' })
  useToolCallRevealStore.setState({ request: null, target: null })
})

describe('turn activity disclosure', () => {
  it('restores a user choice synchronously without mounting another identity’s folded body', () => {
    const first = render(summary('thread-a'))
    expect(screen.queryByRole('button', { name: 'Process action', hidden: true })).toBeNull()
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()
    first.unmount()

    const restored = render(summary('thread-a'))
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Process action' })).toBeInTheDocument()
    restored.rerender(summary('thread-b'))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Process action', hidden: true })).toBeNull()
    restored.rerender(summary('thread-a', 'another-turn'))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    restored.rerender(summary('thread-a'))
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()

    act(() => useWorkspaceProjectsStore.setState({ foregroundProjectId: 'workspace-b' }))
    expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Process action', hidden: true })).toBeNull()
  })

  it('isolates a throwing plugin task icon inside an error boundary and resets when the presenter changes', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => { })
    try {
      const HealthyIcon = (): JSX.Element => <svg data-testid="healthy-plugin-icon" />
      const ThrowingIcon = (): JSX.Element => {
        throw new Error('broken plugin icon')
      }
      registerDesktopPluginBackgroundTaskPresenter('p1', 'job', { icon: HealthyIcon })
      const disposeBroken = registerDesktopPluginBackgroundTaskPresenter('p2', 'job', { icon: ThrowingIcon })
      const wake = { kind: 'task:job' as const, label: 'Build', taskId: 'job_1', status: 'completed', displayText: 'Build finished' }

      const { container } = render(
        <LocaleProvider loadSettings={false}>
          <TaskWakeLine
            threadId="thread-a"
            wake={wake}
            notice={{ id: 'u1', type: 'userMessage', status: 'completed', text: 'Build finished', triggerKind: 'task:job' }}
          />
          <TurnActivitySummary threadId="thread-a" turnId="turn-1" status="worked" taskWake={wake} />
        </LocaleProvider>
      )

      expect(screen.getByText('Build finished')).toBeInTheDocument()
      expect(screen.queryByTestId('healthy-plugin-icon')).toBeNull()
      expect(container.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2)

      act(() => disposeBroken())
      expect(screen.getAllByTestId('healthy-plugin-icon')).toHaveLength(2)
    } finally {
      clearDesktopPluginBackgroundTaskPresenters()
      errorSpy.mockRestore()
    }
  })
})

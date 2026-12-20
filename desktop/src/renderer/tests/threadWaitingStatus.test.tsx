import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThreadTask, ThreadTasksSnapshot } from '../../shared/threadTasks'
import { threadWaitingStatus, useThreadWaitingStatus } from '../components/sidebar/threadWaitingStatus'
import { useThreadTasksStore } from '../stores/threadTasksStore'
import { installDesktopApiMock } from './desktopApiMock'

const threadId = 'fixture-thread'
const idle = { waitingOnApproval: false, waitingOnInput: false }

let publishTasks: (snapshot: ThreadTasksSnapshot) => void = () => {}

function offer(state: ThreadTask['state'], id = threadId): ThreadTasksSnapshot {
  return {
    threadId: id,
    tasks: [{
      id: 'task_00000001',
      threadId: id,
      workspacePath: 'C:/work',
      kind: 'offer',
      state,
      title: 'Write the release notes',
      defaults: {},
      createdAt: '2026-11-15T00:00:00.000Z'
    }]
  }
}

beforeEach(() => {
  useThreadTasksStore.setState({ byThread: {} })
  installDesktopApiMock({
    threadTasks: {
      list: async (id) => ({ threadId: id, tasks: [] }),
      onChanged: vi.fn((listener: (snapshot: ThreadTasksSnapshot) => void) => {
        publishTasks = listener
        return () => {}
      })
    }
  })
})

describe('thread waiting classification', () => {
  it('reports input ahead of approval', () => {
    expect(threadWaitingStatus({ waitingOnApproval: true, waitingOnInput: true })).toBe('input')
    expect(threadWaitingStatus({ waitingOnApproval: true })).toBe('approval')
    expect(threadWaitingStatus(undefined)).toBeNull()
  })

  it('loads existing offers on mount and when the sidebar row changes thread', async () => {
    window.api.threadTasks.list = async (id) => offer('pending', id)
    const { result, rerender } = renderHook(({ id }) => useThreadWaitingStatus(id, idle), {
      initialProps: { id: threadId }
    })

    await waitFor(() => expect(result.current).toBe('input'))

    rerender({ id: 'fixture-other' })
    await waitFor(() => expect(result.current).toBe('input'))
  })

  it('reports a chat as needing an answer while its new-task offer waits, without a server flag', async () => {
    const { result } = await act(async () => renderHook(() => useThreadWaitingStatus(threadId, idle)))
    expect(result.current).toBeNull()

    act(() => publishTasks(offer('pending')))
    expect(result.current).toBe('input')

    act(() => publishTasks(offer('keptHere')))
    expect(result.current).toBeNull()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { wireItemToConversationItem, type ConversationTurn } from '../types/conversation'
import { placeResponses } from '../components/conversation/responseRuns'
import {
  clearDesktopPluginBackgroundTaskPresenters,
  getDesktopPluginBackgroundTaskPresenter,
  registerDesktopPluginBackgroundTaskPresenter
} from '../plugins/desktopPluginBackgroundTasks'
import { canOpenBackgroundTask, openBackgroundTask } from '../utils/backgroundTaskNavigation'

describe('custom plugin background task presentation', () => {
  afterEach(() => {
    clearDesktopPluginBackgroundTaskPresenters()
  })

  it('normalizes valid custom task trigger kinds and ignores reserved or invalid ones', () => {
    const valid = wireItemToConversationItem({
      id: 'u1',
      type: 'userMessage',
      status: 'completed',
      payload: { text: 'Job finished', triggerKind: 'task:job', triggerStatus: 'completed' }
    })
    const reserved = wireItemToConversationItem({
      id: 'u2',
      type: 'userMessage',
      status: 'completed',
      payload: { text: 'Bad', triggerKind: 'task:shell', triggerStatus: 'completed' }
    })
    const invalid = wireItemToConversationItem({
      id: 'u3',
      type: 'userMessage',
      status: 'completed',
      payload: { text: 'Bad', triggerKind: 'task:Bad!', triggerStatus: 'completed' }
    })

    expect(valid.triggerKind).toBe('task:job')
    expect(reserved.triggerKind).toBeUndefined()
    expect(invalid.triggerKind).toBeUndefined()
  })

  it('continues response runs across custom background task wake turns', () => {
    const first: ConversationTurn = {
      id: 'turn-1',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-01-01T12:00:00Z',
      completedAt: '2026-01-01T12:00:05Z',
      items: [
        { id: 'u1', type: 'userMessage', status: 'completed', text: 'Run bundle check', createdAt: '2026-01-01T12:00:00Z' },
        { id: 'a1', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Started check', createdAt: '2026-01-01T12:00:04Z' }
      ]
    }
    const wake: ConversationTurn = {
      id: 'turn-2',
      threadId: 'thread-1',
      status: 'completed',
      startedAt: '2026-01-01T12:00:10Z',
      completedAt: '2026-01-01T12:00:15Z',
      items: [
        {
          id: 'u2',
          type: 'userMessage',
          status: 'completed',
          deliveryMode: 'queued',
          triggerKind: 'task:job',
          triggerLabel: 'Bundle check',
          triggerRefId: 'job_1',
          triggerStatus: 'completed',
          text: 'Build job finished',
          createdAt: '2026-01-01T12:00:10Z'
        },
        { id: 'a2', type: 'agentMessage', status: 'completed', phase: 'final', text: 'Check passed', createdAt: '2026-01-01T12:00:14Z' }
      ]
    }

    const placements = placeResponses([first, wake], { shown: () => true, separated: () => false })
    expect(placements.get('turn-1')?.absorbed).toBe(true)
    expect(placements.get('turn-2')?.leading.map((t) => t.id)).toEqual(['turn-1'])
  })

  it('registers, overrides, restores, and routes open actions for plugin presenters while ignoring reserved kinds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })
    registerDesktopPluginBackgroundTaskPresenter('p1', 'shell', {})
    registerDesktopPluginBackgroundTaskPresenter('p1', 'agent', {})
    expect(getDesktopPluginBackgroundTaskPresenter('shell')).toBeUndefined()
    expect(getDesktopPluginBackgroundTaskPresenter('agent')).toBeUndefined()
    warn.mockRestore()

    const disposeTerminal = registerDesktopPluginBackgroundTaskPresenter('p1', 'terminal', {})
    expect(getDesktopPluginBackgroundTaskPresenter('terminal')).toBeDefined()
    disposeTerminal()

    expect(canOpenBackgroundTask('task:job', 'job_1')).toBe(false)

    const openFirst = vi.fn()
    const openSecond = vi.fn()
    const disposeFirst = registerDesktopPluginBackgroundTaskPresenter('p1', 'job', { open: openFirst })
    expect(canOpenBackgroundTask('task:job', 'job_1')).toBe(true)

    const disposeSecond = registerDesktopPluginBackgroundTaskPresenter('p2', 'job', { open: openSecond })
    openBackgroundTask('thread-1', 'task:job', 'job_1', 'Workflow', undefined, { label: 'Build', status: 'completed' })
    expect(openSecond).toHaveBeenCalledWith({
      threadId: 'thread-1',
      kind: 'job',
      taskId: 'job_1',
      label: 'Build',
      status: 'completed'
    })
    expect(openFirst).not.toHaveBeenCalled()

    disposeSecond()
    openBackgroundTask('thread-1', 'task:job', 'job_1', 'Workflow', undefined, { label: 'Build', status: 'completed' })
    expect(openFirst).toHaveBeenCalledTimes(1)

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => { })
    const disposeThrowing = registerDesktopPluginBackgroundTaskPresenter('p3', 'job', {
      open: () => {
        throw new Error('sync open failure')
      }
    })
    expect(() => openBackgroundTask('thread-1', 'task:job', 'job_1', 'Workflow')).not.toThrow()
    expect(errorSpy).toHaveBeenCalled()
    disposeThrowing()
    errorSpy.mockRestore()

    disposeFirst()
    expect(canOpenBackgroundTask('task:job', 'job_1')).toBe(false)
  })
})

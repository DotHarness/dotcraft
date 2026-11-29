import { describe, expect, it } from 'vitest'
import type { ConversationItem } from '../types/conversation'
import { getTaskStopDisplay } from '../utils/taskStopDisplay'
import { coreToolFields } from './testToolPresentation'

function stop(overrides: Partial<ConversationItem> = {}): ConversationItem {
  return {
    id: 'stop', type: 'toolCall', toolName: 'RenamedStop', status: 'completed',
    ...coreToolFields('TaskStop'),
    presentation: { presentationId: 'core.task', options: { operation: 'stop', kind: 'agent' } },
    arguments: { taskId: 'review_core' },
    result: JSON.stringify({ taskId: '/root/review_core', kind: 'agent', label: 'Core', status: 'stopped' }),
    success: true, createdAt: '', ...overrides
  }
}

describe('TaskStop display data', () => {
  it('keeps the canonical target and returned stopping outcome', () => {
    const item = stop({ result: JSON.stringify({
      taskId: '/root/review_core', kind: 'agent', label: 'Core', status: 'stopping'
    }) })
    expect(getTaskStopDisplay(item, false)).toEqual({
      kind: 'agent', taskId: '/root/review_core', label: 'Core', stopping: true
    })
  })

  it('preserves custom plugin task kinds and prefers the settled result kind over the predicted option', () => {
    const item = stop({
      presentation: { presentationId: 'core.task', options: { operation: 'stop', kind: 'first' } },
      arguments: { taskId: 'job_0123456789ab' },
      result: JSON.stringify({ taskId: 'job_0123456789ab', kind: 'job', label: 'Build bundle', status: 'stopped' })
    })
    expect(getTaskStopDisplay(item, true)).toEqual({
      kind: 'first', taskId: 'job_0123456789ab', label: null, stopping: true
    })
    expect(getTaskStopDisplay(item, false)).toEqual({
      kind: 'job', taskId: 'job_0123456789ab', label: 'Build bundle', stopping: false
    })
  })

  it.each([
    { source: { kind: 'Mcp', sourceId: 'fixture' } },
    { success: false, result: 'Stop failed' }
  ] satisfies Partial<ConversationItem>[])('leaves ineligible or failed calls to their existing renderer: %o', (overrides) => {
    expect(getTaskStopDisplay(stop(overrides), false)).toBeNull()
  })
})

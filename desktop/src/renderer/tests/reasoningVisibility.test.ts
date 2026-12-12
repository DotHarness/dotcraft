import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VISIBLE_REASONING_EFFORTS,
  isReasoningEffortVisible,
  normalizeVisibleReasoningEfforts
} from '../../shared/reasoningVisibility'

describe('reasoning visibility', () => {
  it('hides Max, Ultra, and Persistent by default', () => {
    expect(['low', 'medium', 'high', 'extraHigh'].every((effort) =>
      isReasoningEffortVisible(effort, DEFAULT_VISIBLE_REASONING_EFFORTS))).toBe(true)
    expect(['max', 'ultra', 'persistent'].some((effort) =>
      isReasoningEffortVisible(effort, DEFAULT_VISIBLE_REASONING_EFFORTS))).toBe(false)
  })

  it('keeps a hidden effort visible while it is the current selection', () => {
    expect(isReasoningEffortVisible('persistent', DEFAULT_VISIBLE_REASONING_EFFORTS, 'persistent')).toBe(true)
  })

  it('normalizes stored settings to known, unique efforts', () => {
    expect(normalizeVisibleReasoningEfforts(['low', 'persistent', 'low', 'bogus', 3])).toEqual(['low', 'persistent'])
    expect(normalizeVisibleReasoningEfforts('low')).toBeUndefined()
  })
})

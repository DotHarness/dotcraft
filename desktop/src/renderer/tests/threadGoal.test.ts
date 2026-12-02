import { describe, it, expect } from 'vitest'
import { buildGoalObjective, formatGoalRailProgress } from '../utils/threadGoal'
import type { ThreadGoal } from '../types/thread'

describe('buildGoalObjective', () => {
  it('trims plain text and serializes inline file refs from segments in place', () => {
    expect(buildGoalObjective({ text: '  Improve test coverage  ' })).toBe('Improve test coverage')
    expect(buildGoalObjective({ text: '' })).toBe('')
    expect(buildGoalObjective({
      text: '',
      segments: [
        { type: 'text', value: 'Refactor ' },
        { type: 'file', relativePath: 'src/app.ts' },
        { type: 'text', value: ' carefully' }
      ]
    })).toBe('Refactor @src/app.ts carefully')
  })

  it('appends attached files and images as labeled reference sections', () => {
    expect(buildGoalObjective({
      text: 'Goal body',
      files: [
        { path: 'C:\\repo\\parser.ts', fileName: 'parser.ts' },
        { path: '/a/notes.md', fileName: 'notes.md' }
      ],
      images: [{ tempPath: '/a/shot.png', dataUrl: 'd', fileName: 'shot.png', mimeType: 'image/png' }]
    })).toBe(
      'Goal body\n\nReferenced files:\n- [File #1]: C:\\repo\\parser.ts\n- [File #2]: /a/notes.md\n\nReferenced image files:\n- [Image #1]: /a/shot.png'
    )
  })
})

describe('formatGoalRailProgress', () => {
  const baseGoal: ThreadGoal = {
    threadId: 'thread-1',
    objective: 'Finish feature',
    status: 'active',
    tokensUsed: 12450,
    tokenBudget: null,
    timeUsedSeconds: 185,
    createdAt: 1000,
    updatedAt: 1185
  }

  it('shows compact token progress when budgeted and live elapsed time only while active', () => {
    expect(formatGoalRailProgress({ ...baseGoal, tokenBudget: 100000 }, 1_200_000, 'en')).toBe('12.5K / 100K')
    expect(formatGoalRailProgress(baseGoal, 1_195_000, 'en')).toBe('3m 15s')
    expect(formatGoalRailProgress({ ...baseGoal, status: 'paused' }, 1_900_000, 'en')).toBe('3m 5s')
  })
})

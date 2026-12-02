import { describe, expect, it } from 'vitest'
import { normalizeProjectAppearances } from './projectAppearance'

describe('normalizeProjectAppearances', () => {
  it('keys markers by project identity and drops unknown or default ones', () => {
    expect(normalizeProjectAppearances({
      'C:/fixtures/sample-project/': { color: 'green', marker: { kind: 'icon', icon: 'flask' } },
      'remote:servers:studio:sample-project': { color: 'default', marker: { kind: 'emoji', emoji: ' 🚀 ' } },
      'c:/fixtures/plain': { color: 'default', marker: { kind: 'icon', icon: 'folder' } },
      'c:/fixtures/unknown-icon': { color: 'blue', marker: { kind: 'icon', icon: 'rocket' } },
      'c:/fixtures/unknown-color': { color: 'teal', marker: { kind: 'icon', icon: 'book' } },
      'c:/fixtures/not-emoji': { color: 'default', marker: { kind: 'emoji', emoji: 'ab' } },
      '': { color: 'red', marker: { kind: 'icon', icon: 'book' } }
    })).toEqual({
      'c:/fixtures/sample-project': { color: 'green', marker: { kind: 'icon', icon: 'flask' } },
      'remote:servers:studio:sample-project': { color: 'default', marker: { kind: 'emoji', emoji: '🚀' } }
    })
  })

  it('treats an empty or malformed value as no markers', () => {
    expect(normalizeProjectAppearances({})).toBeUndefined()
    expect(normalizeProjectAppearances([])).toBeUndefined()
    expect(normalizeProjectAppearances('flask')).toBeUndefined()
  })
})

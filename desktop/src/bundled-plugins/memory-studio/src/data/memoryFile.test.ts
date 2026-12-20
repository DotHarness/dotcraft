import { describe, expect, it } from 'vitest'
import { parseMemoryFile } from './memoryFile'

describe('memory file headers', () => {
  it('parses frontmatter fields and body', () => {
    const source = [
      '---',
      'name: test-style',
      'description: >-',
      '  Prefers behavior tests',
      '  over snapshots',
      'metadata: { type: feedback, source: imported }',
      'origin: 2026-11-19',
      '---',
      '',
      'Body text.'
    ].join('\n')

    expect(parseMemoryFile(source)).toEqual({
      name: 'test-style',
      description: 'Prefers behavior tests over snapshots',
      type: 'feedback',
      body: 'Body text.',
      invalidHeader: false
    })
  })

  it('marks a header that is not a YAML mapping', () => {
    expect(parseMemoryFile('---\nname: [unclosed\n---\nBody').invalidHeader).toBe(true)
  })
})

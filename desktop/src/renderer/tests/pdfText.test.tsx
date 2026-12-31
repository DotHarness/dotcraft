import { describe, expect, it } from 'vitest'
import { findMatches, matchRange, pageText } from '../components/detail/viewers/pdf/pdfText'

const run = (str: string, hasEOL = false) => ({ str, hasEOL })

describe('PDF text search', () => {
  it('finds phrases on every page across runs and line breaks, whatever the case', () => {
    const pages = [
      pageText([run('Total '), run('revenue', true), run('grew. Total'), run('', true)]),
      pageText([run('nothing here')]),
      pageText([run('TOTAL REVENUE')])
    ]
    expect(findMatches(pages, ' total   revenue ')).toEqual([{ page: 1, start: 0, end: 13 }, { page: 3, start: 0, end: 13 }])
    expect(findMatches(pages, 'grew.')).toEqual([{ page: 1, start: 14, end: 19 }])
    expect(findMatches(pages, '  ')).toEqual([])
  })

  it('finds a word a line break splits in text written without spaces', () => {
    expect(findMatches([pageText([run('季度营', true), run('收增长')])], '营收')).toEqual([{ page: 1, start: 2, end: 5 }])
  })

  it('selects exactly the matched text in the drawn runs', () => {
    const parts = [run('Total '), run('revenue', true), run('grew')]
    const host = document.createElement('div')
    const runs = parts.map(({ str }) => {
      const span = document.createElement('span')
      span.textContent = str
      host.append(span)
      return span
    })
    const page = pageText(parts)
    const [match] = findMatches([page], 'al rev')
    expect(matchRange(page, runs, match!)?.toString()).toBe('al rev')
    expect(matchRange(page, runs, findMatches([page], 'revenue grew')[0]!)?.toString()).toBe('revenuegrew')
  })
})

import { describe, expect, it } from 'vitest'
import { addReported, autoFixAvailability, newFindings, startReport } from '../pullWatch/pullFindings'
import type { PullComment, PullSnapshot } from '../pullSnapshot'

const failed = (name: string) => ({ name, url: '', state: 'failed' as const })
const comment = (id: string, overrides: Partial<PullComment> = {}): PullComment => ({
  id, source: 'trusted', author: 'reviewer', body: id, url: '', createdAt: '', thread: null, ...overrides
})
const inThread = (id: string, resolved = false, source: PullComment['source'] = 'trusted') =>
  comment(id, { source, thread: { resolved, path: 'a.ts', line: 1 } })

function snapshot(overrides: Partial<PullSnapshot> = {}): PullSnapshot {
  return {
    url: '', commit: 'c1', fromFork: false, openedByViewer: true, canPush: true, conflict: false, checks: [], comments: [], ...overrides
  }
}

describe('pull request findings', () => {
  it('starts with what is wrong now and leaves out earlier comments outside threads', () => {
    const start = snapshot({
      checks: [failed('test')], conflict: true,
      comments: [comment('old'), inThread('open'), inThread('settled', true), inThread('mine', false, 'own')]
    })
    expect(newFindings(start, startReport(start))).toMatchObject({
      failedChecks: [{ name: 'test' }], conflict: 'new', comments: [{ id: 'open' }]
    })
  })

  it('reports each finding once, and marks a conflict that survives a new commit as persisted', () => {
    const first = snapshot({ baseRef: 'main', checks: [failed('test')], conflict: true, comments: [inThread('open')] })
    const reported = addReported(startReport(first), newFindings(first, startReport(first))!)
    expect(newFindings(first, reported)).toBeNull()
    expect(newFindings({ ...first, checks: [failed('test'), failed('lint')] }, reported)?.failedChecks).toEqual([failed('lint')])
    expect(newFindings({ ...first, commit: 'c2' }, reported)).toMatchObject({
      commit: 'c2', baseRef: 'main', failedChecks: [{ name: 'test' }], conflict: 'persisted', comments: []
    })
  })

  it('counts outside comments without reporting them on their own', () => {
    const reported = startReport(snapshot())
    const outside = comment('stranger', { source: 'outside' })
    expect(newFindings(snapshot({ comments: [outside] }), reported)).toBeNull()
    const findings = newFindings(snapshot({ comments: [outside, comment('reviewer')] }), reported)!
    expect(findings).toMatchObject({ comments: [{ id: 'reviewer' }], omittedComments: ['stranger'] })
    expect(addReported(reported, findings).comments).toEqual(['reviewer', 'stranger'])
  })

  it('leaves comments beyond the limit for the next event', () => {
    const many = snapshot({ comments: Array.from({ length: 25 }, (_, index) => comment(`c${index}`)) })
    const reported = startReport(snapshot())
    const first = newFindings(many, reported)!
    expect(first.comments).toHaveLength(20)
    expect(newFindings(many, addReported(reported, first))?.comments.map((entry) => entry.id)).toEqual(['c20', 'c21', 'c22', 'c23', 'c24'])
  })

  it('says why a pull request cannot be watched', () => {
    expect(autoFixAvailability(snapshot())).toBe('available')
    expect(autoFixAvailability(snapshot({ openedByViewer: false, canPush: false }))).toBe('notYours')
    expect(autoFixAvailability(snapshot({ fromFork: true }))).toBe('fork')
    expect(autoFixAvailability(snapshot({ canPush: false }))).toBe('noPush')
  })
})

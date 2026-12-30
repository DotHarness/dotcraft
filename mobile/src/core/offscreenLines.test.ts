import { describe, expect, it } from 'vitest'
import { matchesLines, NO_OFFSCREEN_LINES, offscreenLines, transcriptRows, type MeasuredLine } from './offscreenLines'
import type { TranscriptEntry } from './transcript'

const GAP = 10
const SCREEN = 100

function chat(count: number) {
  const lines = Array.from({ length: count }, (_, index): TranscriptEntry => ({ kind: 'notice', id: `line-${index}`, notice: 'allowedOnce' }))
  const measured = new Map(lines.map((entry): [string, MeasuredLine] => [entry.id, { entry, height: 90 }]))
  return { lines, measured }
}

function at(line: number) {
  return { offset: line * SCREEN, height: SCREEN, gap: GAP }
}

function shown(lines: TranscriptEntry[], offscreen: ReturnType<typeof offscreenLines>) {
  return transcriptRows(lines, offscreen, GAP).flatMap((row) => (row.kind === 'line' ? [lines.indexOf(row.entry)] : []))
}

describe('offscreenLines', () => {
  it('keeps the lines around the viewport and the newest ones', () => {
    const { lines, measured } = chat(40)
    const visible = shown(lines, offscreenLines(lines, measured, new Set(), at(15), NO_OFFSCREEN_LINES))
    expect(visible).toEqual(expect.arrayContaining([13, 14, 15, 16, 17, 38, 39]))
    expect(visible).not.toContain(0)
    expect(visible).not.toContain(28)
  })

  it('holds the place of unmounted lines exactly', () => {
    const { lines, measured } = chat(40)
    const rows = transcriptRows(lines, offscreenLines(lines, measured, new Set(), at(15), NO_OFFSCREEN_LINES), GAP)
    const total = rows.reduce((sum, row) => sum + (row.kind === 'space' ? row.height : 90), 0) + GAP * (rows.length - 1)
    expect(rows.filter((row) => row.kind === 'space')).toHaveLength(2)
    expect(total).toBe(40 * 90 + 39 * GAP)
  })

  it('keeps lines the reader touched and lines not measured yet', () => {
    const { lines, measured } = chat(40)
    measured.delete('line-1')
    const visible = shown(lines, offscreenLines(lines, measured, new Set(['line-3']), at(39), NO_OFFSCREEN_LINES))
    expect(visible).toEqual(expect.arrayContaining([1, 3]))
    expect(visible).not.toContain(2)
  })

  it('shows an unmounted line again once its entry changes', () => {
    const { lines, measured } = chat(40)
    const offscreen = offscreenLines(lines, measured, new Set(), at(39), NO_OFFSCREEN_LINES)
    const changed = lines.map((entry, index) => (index === 5 ? { ...entry } : entry))
    expect(shown(changed, offscreen)).toContain(5)
  })

  it('rejects a position read before older lines were added', () => {
    const { lines, measured } = chat(40)
    const view = { contentHeight: 20 * SCREEN, height: SCREEN, gap: GAP }
    expect(matchesLines(lines.slice(20), measured, view)).toBe(true)
    expect(matchesLines(lines, measured, view)).toBe(false)
    expect(matchesLines(lines, measured, { ...view, contentHeight: 40 * SCREEN })).toBe(true)

    const unmeasured = new Map([...measured].slice(20))
    expect(matchesLines(lines, unmeasured, view)).toBe(false)
    expect(matchesLines([...lines.slice(20), { ...lines[0], id: 'new' }], unmeasured, view)).toBe(true)

    const thinking: TranscriptEntry = { kind: 'thinking', id: 'thinking', working: false, heading: null }
    expect(matchesLines([thinking, ...lines.slice(20)], measured, view)).toBe(true)
  })

  it('brings lines back before they are reached', () => {
    const { lines, measured } = chat(40)
    const first = offscreenLines(lines, measured, new Set(), at(20), NO_OFFSCREEN_LINES)
    expect(shown(lines, offscreenLines(lines, measured, new Set(), at(17), first))).toEqual(expect.arrayContaining([15, 16, 17]))
  })
})

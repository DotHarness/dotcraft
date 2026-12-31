import { showsActivityTiming } from './transcriptLayout'
import type { TranscriptEntry } from './transcriptTypes'

export interface MeasuredLine {
  entry: TranscriptEntry
  height: number
}

export type OffscreenLines = ReadonlyMap<string, MeasuredLine>

export type TranscriptRow =
  | { kind: 'line'; entry: TranscriptEntry; previous?: TranscriptEntry }
  | { kind: 'space'; id: string; height: number }

export const NO_OFFSCREEN_LINES: OffscreenLines = new Map()

// In screens. The gaps between them keep small scrolls from rendering anything.
const NEAR = 2
const FAR = 3
const LEFT_BEHIND = 5

// A view around a line that renders nothing would leave a gap.
export function canBeEmpty(entry: TranscriptEntry): boolean {
  return entry.kind === 'thinking' || entry.kind === 'nextStep' || (entry.kind === 'activity' && (entry.status === 'working' || !showsActivityTiming(entry)))
}

// A scroll event sent before older lines arrived still carries the position from before them.
export function matchesLines(
  lines: readonly TranscriptEntry[],
  measured: OffscreenLines,
  view: { contentHeight: number; height: number; gap: number },
): boolean {
  const last = lines.findLastIndex((entry) => measured.has(entry.id))
  let total = 0
  for (let index = 0; index <= last; index += 1) {
    if (canBeEmpty(lines[index])) continue
    const line = measured.get(lines[index].id)
    if (!line) return false
    total += line.height + view.gap
  }
  return total - view.contentHeight < view.height
}

export function offscreenLines(
  lines: readonly TranscriptEntry[],
  measured: OffscreenLines,
  kept: ReadonlySet<string>,
  view: { offset: number; height: number; gap: number },
  current: OffscreenLines,
): OffscreenLines {
  let top = 0
  const placed = lines.filter((entry) => !canBeEmpty(entry)).map((entry) => {
    const line = measured.get(entry.id)
    const known = line?.entry === entry ? line : null
    const start = top
    top += (line?.height ?? 0) + view.gap
    return { entry, known, start, end: top - view.gap }
  })
  const end = top - view.gap
  const removable = placed.flatMap(({ entry, known, start, end: bottom }) => {
    if (!known || kept.has(entry.id)) return []
    const fromView = Math.max(start - view.offset - view.height, view.offset - bottom, 0)
    return [{ known, id: entry.id, distance: Math.min(fromView, end - bottom) / view.height }]
  })
  const settled = removable.every(({ known, id, distance }) =>
    current.get(id)?.entry === known.entry ? distance > NEAR : distance <= LEFT_BEHIND)
  if (settled) return current
  return new Map(removable.filter(({ distance }) => distance > FAR).map(({ id, known }) => [id, known]))
}

export function transcriptRows(lines: readonly TranscriptEntry[], offscreen: OffscreenLines, gap: number): TranscriptRow[] {
  const rows: TranscriptRow[] = []
  lines.forEach((entry, index) => {
    const hidden = offscreen.get(entry.id)
    if (hidden?.entry !== entry) {
      rows.push({ kind: 'line', entry, previous: lines[index - 1] })
      return
    }
    const last = rows.at(-1)
    if (last?.kind === 'space') last.height += gap + hidden.height
    else rows.push({ kind: 'space', id: `space-${entry.id}`, height: hidden.height })
  })
  return rows
}

import { useCallback, useMemo, useRef, useState } from 'react'
import { matchesLines, NO_OFFSCREEN_LINES, offscreenLines, transcriptRows, type MeasuredLine } from '../../core/offscreenLines'
import type { TranscriptEntry } from '../../core/transcript'

export function useOffscreenLines(lines: TranscriptEntry[], gap: number) {
  const [offscreen, setOffscreen] = useState(NO_OFFSCREEN_LINES)
  const measured = useRef(new Map<string, MeasuredLine>())
  const kept = useRef(new Set<string>())
  const width = useRef(0)
  const rows = useMemo(() => transcriptRows(lines, offscreen, gap), [lines, offscreen, gap])

  const onLine = useMemo(() => ({
    measure: (entry: TranscriptEntry, height: number) => void measured.current.set(entry.id, { entry, height }),
    update: (entry: TranscriptEntry) => {
      const line = measured.current.get(entry.id)
      if (line) measured.current.set(entry.id, { entry, height: line.height })
    },
    keep: (id: string) => void kept.current.add(id),
  }), [])

  const onWidth = useCallback((next: number) => {
    if (width.current && width.current !== next) {
      measured.current.clear()
      setOffscreen(NO_OFFSCREEN_LINES)
    }
    width.current = next
  }, [])

  const onView = (offset: number, height: number, contentHeight: number) => {
    if (!matchesLines(lines, measured.current, { contentHeight, height, gap })) return false
    setOffscreen((current) => offscreenLines(lines, measured.current, kept.current, { offset, height, gap }, current))
    return true
  }

  return { rows, onLine, onWidth, onView }
}

export type LineEvents = ReturnType<typeof useOffscreenLines>['onLine']

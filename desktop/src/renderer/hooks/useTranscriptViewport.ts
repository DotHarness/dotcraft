import { useLayoutEffect } from 'react'
import { useAutoScroll, type TranscriptScrollPosition } from './useAutoScroll'
import { clearTurnWindows, readAnchor, restoreAnchorTop, type ReadingAnchor } from '../components/conversation/virtualization/turnViewport'

const positions = new Map<string, TranscriptScrollPosition & { anchor?: ReadingAnchor }>()
const LATEST: TranscriptScrollPosition = { scrollTop: 0, followBottom: true }

export function clearTranscriptViewportPositions(): void {
  positions.clear()
  clearTurnWindows()
}

export function useTranscriptViewport(
  contentLength: number, identity: string, ready = true
): ReturnType<typeof useAutoScroll> {
  const viewport = useAutoScroll(contentLength, ready)
  const { scrollRef, restorePosition } = viewport

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!ready || !element) return
    const saved = positions.get(identity)
    restorePosition(saved?.anchor
      ? { scrollTop: restoreAnchorTop(element, saved.anchor), followBottom: false }
      : saved ?? LATEST)
    return () => {
      const followBottom = viewport.scrollController.isFollowingBottom()
      positions.set(identity, {
        scrollTop: element.scrollTop,
        followBottom,
        anchor: followBottom ? undefined : readAnchor(element)
      })
    }
  }, [identity, ready, restorePosition, scrollRef, viewport.scrollController])

  return viewport
}

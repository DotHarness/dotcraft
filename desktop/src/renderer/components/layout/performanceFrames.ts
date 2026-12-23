import type { FrameReading } from '../../../shared/performanceReadout'

const WINDOW_MS = 1_000

/** Reports once a second while the document is visible. */
export function watchFrames(onReading: (reading: FrameReading) => void): () => void {
  let request = 0
  let windowStart: number | null = null
  let previous = 0
  let frames = 0
  let longest = 0

  const onFrame = (now: number): void => {
    if (windowStart === null) {
      windowStart = now
    } else {
      frames += 1
      longest = Math.max(longest, now - previous)
      const elapsed = now - windowStart
      if (elapsed >= WINDOW_MS) {
        onReading({ fps: Math.round((frames * 1_000) / elapsed), longestFrameMs: Math.round(longest) })
        windowStart = now
        frames = 0
        longest = 0
      }
    }
    previous = now
    request = requestAnimationFrame(onFrame)
  }

  const restart = (): void => {
    cancelAnimationFrame(request)
    windowStart = null
    frames = 0
    longest = 0
    if (!document.hidden) request = requestAnimationFrame(onFrame)
  }

  restart()
  document.addEventListener('visibilitychange', restart)
  return () => {
    cancelAnimationFrame(request)
    document.removeEventListener('visibilitychange', restart)
  }
}

import { useEffect, useRef, useState } from 'react'
import { fileCacheKey } from '../cacheKey'
import type { FileHighlightResult, HighlightedLine } from '../types'
import { useHighlighterPool } from './HighlightProvider'

const STREAM_INTERVAL_MS = 120

interface FenceHighlight {
  lang: string
  contents: string
  lines: HighlightedLine[]
}

export function useFenceHighlight(
  lang: string | undefined,
  contents: string,
  streaming: boolean
): FenceHighlight | undefined {
  const pool = useHighlighterPool()
  const subscriber = useRef({}).current
  const lastStart = useRef(-Infinity)
  const [highlight, setHighlight] = useState<FenceHighlight>()

  useEffect(() => () => pool?.release(subscriber), [pool, subscriber])

  useEffect(() => {
    if (!pool) return
    if (!lang || !contents) {
      pool.release(subscriber)
      return
    }
    const start = (): void => {
      lastStart.current = performance.now()
      const request = {
        name: 'fence',
        lang,
        contents,
        cacheKey: streaming ? undefined : fileCacheKey('fence', lang, contents)
      }
      const apply = ({ lines }: FileHighlightResult): void => setHighlight({ lang, contents, lines })
      const cached = pool.requestFile(subscriber, request, apply)
      if (cached) apply(cached)
    }

    const delay = lastStart.current + STREAM_INTERVAL_MS - performance.now()
    if (!streaming || delay <= 0) return start()
    const timer = setTimeout(start, Math.ceil(delay))
    return () => clearTimeout(timer)
  }, [pool, subscriber, lang, contents, streaming])

  return highlight && highlight.lang === lang && contents.startsWith(highlight.contents)
    ? highlight
    : undefined
}

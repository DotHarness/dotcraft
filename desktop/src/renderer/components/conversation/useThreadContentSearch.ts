import { useEffect, useState } from 'react'
import { captureThreadConnection, type CapturedThreadConnection } from '../../stores/threadConnectionStore'
import type { ThreadSummary } from '../../types/thread'

const SEARCH_DEBOUNCE_MS = 100
const SEARCH_LIMIT = 50
const NO_THREADS: ThreadSummary[] = []

export interface ThreadContentSearch {
  threads: ThreadSummary[]
  pending: boolean
}

export function useThreadContentSearch(
  query: string,
  projectId: string | undefined,
  threadId: string | null
): ThreadContentSearch {
  const term = projectId === undefined ? '' : query.trim()
  const [answer, setAnswer] = useState<{ term: string; projectId: string; threads: ThreadSummary[] }>()

  useEffect(() => {
    if (!term || projectId === undefined) return
    const { request } = captureThreadConnection(threadId)
    let current = true
    const timer = setTimeout(() => {
      void searchThreadContents(term, request).then((threads) => {
        if (current) setAnswer({ term, projectId, threads })
      })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [projectId, term, threadId])

  const answered = answer?.term === term && answer.projectId === projectId
  return { threads: answered ? answer.threads : NO_THREADS, pending: term !== '' && !answered }
}

async function searchThreadContents(term: string, request: CapturedThreadConnection['request']): Promise<ThreadSummary[]> {
  try {
    const result = await request('thread/search', {
      searchTerm: term,
      limit: SEARCH_LIMIT,
      sortKey: 'lastActiveAt',
      archived: false
    })
    return result.data.map((match) => match.thread as unknown as ThreadSummary)
  } catch {
    return NO_THREADS
  }
}

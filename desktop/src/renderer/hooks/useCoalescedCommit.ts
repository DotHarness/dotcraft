import { useCallback, useEffect, useMemo, useRef } from 'react'

export const SELECTION_COMMIT_DELAY_MS = 320

export interface CoalescedCommit<T> {
  schedule: (value: T) => void
  flush: () => void
  cancel: () => void
}

export function useCoalescedCommit<T>(commit: (value: T) => void): CoalescedCommit<T> {
  const latestCommit = useRef(commit)
  latestCommit.current = commit
  const pending = useRef<{ value: T } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancel = useCallback((): void => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    pending.current = null
  }, [])

  const flush = useCallback((): void => {
    const next = pending.current
    cancel()
    if (next) latestCommit.current(next.value)
  }, [cancel])

  const schedule = useCallback((value: T): void => {
    pending.current = { value }
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(flush, SELECTION_COMMIT_DELAY_MS)
  }, [flush])

  useEffect(() => flush, [flush])

  return useMemo(() => ({ schedule, flush, cancel }), [cancel, flush, schedule])
}

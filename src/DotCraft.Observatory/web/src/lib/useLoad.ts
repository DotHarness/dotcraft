import { useCallback, useEffect, useState } from 'react'
import { useObservatory } from './context'
import { useFilters, type Filters } from './filters'
import { timeRange, type TimeRange } from './range'
import type { JsonRequest } from './api'

export interface Loaded<T> {
  /** The last data that loaded, kept while newer data loads or fails. */
  data?: T
  loading: boolean
  error?: Error
  retry: () => void
}

export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [state, setState] = useState<Omit<Loaded<T>, 'retry'>>({ loading: true })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setState(({ data }) => ({ data, loading: true }))
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data, loading: false })
      },
      (error: Error) => {
        if (!controller.signal.aborted) setState(({ data }) => ({ data, loading: false, error }))
      },
    )
    return () => controller.abort()
  }, [key, attempt])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { ...state, retry }
}

interface RangeReader {
  range: TimeRange
  get: <T>(endpoint: string, options?: { previous?: boolean; params?: Record<string, string> }) => Promise<T>
}

export function rangeReader(filters: Filters, request: JsonRequest, signal: AbortSignal): RangeReader {
  const range = timeRange(filters.range)
  return {
    range,
    get: (endpoint, { previous, params } = {}) => {
      const { from, to } = previous ? range.previous : range
      const query = new URLSearchParams({
        from: from.toISOString(),
        to: to.toISOString(),
        bucket: range.hourly ? 'hour' : 'day',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...params,
      })
      if (filters.user) query.set('user', filters.user)
      if (filters.model) query.set('model', filters.model)
      return request(`/api/${endpoint}?${query}`, signal)
    },
  }
}

/** Loads what a page shows for the current filters, with the buckets it was asked for. */
export function useRangeLoad<T extends object>(
  load: (reader: RangeReader) => Promise<T>,
  key = '',
): Loaded<T & { buckets: string[] }> {
  const { request } = useObservatory()
  const [filters] = useFilters()
  return useLoad(`${filters.range}/${filters.user}/${filters.model}/${key}`, async (signal) => {
    const reader = rangeReader(filters, request, signal)
    return { ...(await load(reader)), buckets: reader.range.buckets }
  })
}

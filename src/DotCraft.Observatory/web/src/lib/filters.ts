import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { RANGES, type RangeKey } from './range'

export interface Filters {
  range: RangeKey
  user: string
  model: string
}

const FILTER_KEYS = ['range', 'user', 'model'] as const

export function useFilters(): [Filters, (patch: Partial<Filters>) => void] {
  const [params, setParams] = useSearchParams()
  const range = RANGES.find((key) => key === params.get('range')) ?? '7d'
  const user = params.get('user') ?? ''
  const model = params.get('model') ?? ''
  const filters = useMemo(() => ({ range, user, model }), [range, user, model])

  const update = useCallback(
    (patch: Partial<Filters>) =>
      setParams((current) => {
        const next = new URLSearchParams(current)
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        return next
      }, { replace: true }),
    [setParams],
  )
  return [filters, update]
}

/** Builds in-app addresses that carry the current filters along. */
export function useHref(): (path: string, extra?: Record<string, string>) => string {
  const [params] = useSearchParams()
  return (path, extra) => {
    const kept = new URLSearchParams(extra)
    for (const key of FILTER_KEYS) {
      const value = params.get(key)
      if (value) kept.set(key, value)
    }
    return kept.size > 0 ? `${path}?${kept}` : path
  }
}

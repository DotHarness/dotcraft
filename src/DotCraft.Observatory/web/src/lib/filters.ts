import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { RANGES, type Filters, type RangeKey } from './api'
export function useFilters(): [Filters, (next: Partial<Filters>) => void] {
  const [params, setParams] = useSearchParams()

  const filters = useMemo<Filters>(() => {
    const range = params.get('range') as RangeKey | null
    return {
      range: RANGES.some((r) => r.key === range) ? (range as RangeKey) : '7d',
      user: params.get('user') ?? undefined,
      model: params.get('model') ?? undefined,
    }
  }, [params])

  const update = useCallback(
    (next: Partial<Filters>) => {
      setParams(
        (current) => {
          const merged = new URLSearchParams(current)
          for (const [key, value] of Object.entries(next)) {
            if (value) merged.set(key, value)
            else merged.delete(key)
          }
          return merged
        },
        { replace: true },
      )
    },
    [setParams],
  )

  return [filters, update]
}
export function useFilterSearch(): string {
  const [params] = useSearchParams()
  const kept = new URLSearchParams()
  for (const key of ['range', 'user', 'model']) {
    const value = params.get(key)
    if (value) kept.set(key, value)
  }
  const text = kept.toString()
  return text ? `?${text}` : ''
}

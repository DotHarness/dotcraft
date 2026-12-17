import { useEffect, useRef } from 'react'
import { registerFindSurface } from './registry'
import { useFindStore } from '../stores/findStore'
import type { FindMatch, FindSurface } from './types'

export interface UseFindSurfaceOptions {
  /** Stable identity, e.g. `file:<path>`; `undefined` skips registration. */
  id: string | undefined
  domain: FindSurface['domain']
  priority: number
  getSegments: FindSurface['getSegments']
  getContainer: () => HTMLElement | null
  reveal?: FindSurface['reveal']
  /** A change means the surface's text changed. Keep it cheap: a length, a version. */
  contentKey?: string | number
}

// Callbacks live in a ref so rebuilding them does not re-register the surface.
// Only identity or the presence of an optional capability changes registration.
export function useFindSurface(options: UseFindSurfaceOptions): void {
  const { id, domain, priority, contentKey } = options
  const hasReveal = options.reveal !== undefined
  const latest = useRef(options)
  latest.current = options

  useEffect(() => {
    if (id === undefined) return
    return registerFindSurface({
      id,
      domain,
      priority,
      getSegments: (query) => latest.current.getSegments(query),
      getContainer: () => latest.current.getContainer(),
      ...(hasReveal
        ? { reveal: (match: FindMatch) => latest.current.reveal?.(match) }
        : {})
    })
  }, [id, domain, priority, hasReveal])

  useEffect(() => {
    if (id === undefined) return
    useFindStore.getState().refresh()
  }, [id, contentKey])
}

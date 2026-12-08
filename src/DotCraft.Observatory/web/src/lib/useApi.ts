import { useEffect, useState } from 'react'
import { getJson } from './api'

export type ApiState<T> =
  | { status: 'loading'; data?: T }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: Error; data?: T }
export function useApi<T>(path: string | null): ApiState<T> {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading' })

  useEffect(() => {
    if (path === null) return
    const controller = new AbortController()
    setState((previous) => ({ status: 'loading', data: previous.data }))
    getJson<T>(path, controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState((previous) => ({ status: 'error', error: error as Error, data: previous.data }))
      })
    return () => controller.abort()
  }, [path])

  return state
}

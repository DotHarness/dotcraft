import { createContext, useContext } from 'react'
import type { Facets, JsonRequest } from './api'
import type { ObservatoryCopy } from './copy'

interface ObservatoryEnvironment {
  copy: ObservatoryCopy
  locale: string
  request: JsonRequest
  facets: Facets
}

export const ObservatoryContext = createContext<ObservatoryEnvironment | null>(null)

export function useObservatory(): ObservatoryEnvironment {
  const value = useContext(ObservatoryContext)
  if (!value) throw new Error('Observatory components need ObservatoryContext')
  return value
}

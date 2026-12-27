import { useEffect, useRef, useState } from 'react'
import {
  modelServiceHost,
  modelServiceId,
  modelServiceLabel,
  validModelServiceAddress,
  type ModelServiceConnection,
  type ModelServiceResult
} from '../../../shared/modelService'
import type { WorkspaceSetupProviderSummary } from '../../../shared/workspaceSetup'
import { useT } from '../../contexts/LocaleContext'

interface ConnectedService {
  host: string
  providers: WorkspaceSetupProviderSummary[]
}

export interface SetupModelService {
  savedProviders: WorkspaceSetupProviderSummary[]
  offered: boolean
  endpoint: string
  token: string
  pending: boolean
  problem: string | null
  connected: ConnectedService | null
  canConnect: boolean
  update(partial: { endpoint?: string; token?: string }): void
  connect(): Promise<boolean>
}

function connectedFrom(result: ModelServiceResult): ConnectedService | null {
  if (result.kind !== 'success' || !result.connection) return null
  const serviceName = modelServiceLabel(result.connection)
  return {
    host: modelServiceHost(result.connection.endpoint) || result.connection.endpoint,
    providers: result.providers.map((provider) => ({ ...provider, serviceName }))
  }
}

export function useSetupModelService(
  saved: ModelServiceConnection | undefined,
  onSavedProviders: (providers: WorkspaceSetupProviderSummary[]) => void
): SetupModelService {
  const t = useT()
  const [existing, setExisting] = useState(saved)
  const [checkingSaved, setCheckingSaved] = useState(saved != null)
  const [savedProviders, setSavedProviders] = useState<WorkspaceSetupProviderSummary[]>([])
  const [draft, setDraft] = useState({ endpoint: saved?.endpoint ?? '', token: '' })
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [connected, setConnected] = useState<ConnectedService | null>(null)
  const notify = useRef(onSavedProviders)
  notify.current = onSavedProviders
  const hadSaved = useRef(saved != null).current

  useEffect(() => {
    if (!hadSaved) return
    let live = true
    void window.api.modelService.get()
      .then((result) => {
        const providers = connectedFrom(result)?.providers ?? []
        if (!live) return
        setSavedProviders(providers)
        if (providers.length > 0) notify.current(providers)
      })
      .catch(() => undefined)
      .finally(() => { if (live) setCheckingSaved(false) })
    return () => { live = false }
  }, [hadSaved])

  async function connect(): Promise<boolean> {
    const endpoint = draft.endpoint.trim()
    setPending(true)
    setProblem(null)
    try {
      const result = await window.api.modelService.connect({
        id: existing?.id && existing.endpoint === endpoint ? existing.id : modelServiceId(endpoint),
        displayName: existing?.endpoint === endpoint ? existing.displayName : '',
        endpoint,
        token: draft.token.trim(),
        replace: existing != null
      })
      if (result.kind === 'error') {
        setProblem(result.errorCode === 'unauthorized'
          ? t('modelService.refused')
          : result.errorCode === 'unavailable' ? t('modelService.unreachable') : result.errorMessage)
        return false
      }
      setExisting(result.connection ?? undefined)
      const service = connectedFrom(result)
      if (!service?.providers.length) {
        setProblem(t('modelService.empty'))
        return false
      }
      setConnected(service)
      return true
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
      return false
    } finally {
      setPending(false)
    }
  }

  return {
    savedProviders,
    offered: !checkingSaved && savedProviders.length === 0,
    ...draft,
    pending,
    problem,
    connected,
    canConnect: validModelServiceAddress(draft.endpoint) && draft.token.trim() !== '',
    update(partial) {
      setDraft((current) => ({ ...current, ...partial }))
      setConnected(null)
      setProblem(null)
    },
    connect
  }
}

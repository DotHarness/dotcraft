import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { requestWorkspaceResource } from '../../stores/workspaceResourceScope'
import { useSettingsResourceScope } from '../settings/useSettingsProviderResources'
import { errorMessage, type MemoryClient } from './data/client'
import { appServerFs } from './data/memoryFs'
import { listStores, loadStore, type StoreContents } from './data/stores'
import { useMemoryDialogStore } from './memoryDialogStore'
import { readPolicyDefaults, readPolicyState, type PolicyState } from './policy/policy'

export interface Loaded<T> {
  status: 'idle' | 'loading' | 'ready' | 'error'
  value: T | null
  error: string | null
  reload(): void
}

export function useMemoryClient(enabled: boolean): MemoryClient | null {
  const scope = useSettingsResourceScope(enabled)
  return useMemo(() => scope && {
    request: (method, params, timeoutMs) => requestWorkspaceResource(scope, method, params, timeoutMs)
  }, [scope])
}

export function onConfigRegion(pattern: RegExp, listener: () => void): () => void {
  return window.api.appServer.onNotification((event) => {
    if (event.method === 'config/changed' && event.params.regions?.some((region) => pattern.test(region))) listener()
  })
}

function useLoaded<T>(client: MemoryClient | null, load: (client: MemoryClient) => Promise<T>, regions: RegExp): Loaded<T> {
  const [state, setState] = useState<Omit<Loaded<T>, 'reload'>>({ status: 'idle', value: null, error: null })
  const sequence = useRef(0)
  const reload = useCallback(() => {
    const current = ++sequence.current
    if (!client) {
      setState({ status: 'idle', value: null, error: null })
      return
    }
    setState((previous) => previous.value == null ? { status: 'loading', value: null, error: null } : previous)
    load(client).then(
      (value) => { if (current === sequence.current) setState({ status: 'ready', value, error: null }) },
      (error: unknown) => { if (current === sequence.current) setState({ status: 'error', value: null, error: errorMessage(error) }) }
    )
  }, [client, load])
  useEffect(() => {
    reload()
    const stop = onConfigRegion(regions, reload)
    return () => {
      sequence.current += 1
      stop()
    }
  }, [regions, reload])
  return { ...state, reload }
}

const MEMORY_REGION = /^memory$/i
const POLICY_REGIONS = /^memory/i

async function loadStores(client: MemoryClient): Promise<StoreContents[]> {
  const fs = appServerFs(client)
  return Promise.all((await listStores(client)).map((store) => loadStore(fs, store)))
}

async function loadRuns(client: MemoryClient): Promise<DreamsRunState[]> {
  return (await client.request('dreams/list', {})).runs ?? []
}

async function loadPolicy(client: MemoryClient): Promise<PolicyState> {
  const [schema, read] = await Promise.all([
    client.request('config/schema', {}),
    client.request('config/read', { includeLayers: true })
  ])
  return readPolicyState(readPolicyDefaults(schema), read)
}

export function useStores(client: MemoryClient | null): Loaded<StoreContents[]> {
  const loaded = useLoaded(client, loadStores, MEMORY_REGION)
  const { reload } = loaded
  useEffect(() => useMemoryDialogStore.subscribe((state, previous) => {
    if (state.deletions !== previous.deletions) reload()
  }), [reload])
  return loaded
}

export function useDreamRuns(client: MemoryClient | null): Loaded<DreamsRunState[]> {
  return useLoaded(client, loadRuns, MEMORY_REGION)
}

export function usePolicyState(client: MemoryClient | null): Loaded<PolicyState> {
  return useLoaded(client, loadPolicy, POLICY_REGIONS)
}

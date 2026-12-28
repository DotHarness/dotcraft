import type { DreamsRunState } from '@dotcraft/sdk/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { requestWorkspaceResource, type WorkspaceResourceScope } from '../../stores/workspaceResourceScope'
import { errorMessage, type MemoryClient } from './data/client'
import { appServerFs } from './data/memoryFs'
import { connectionSignature, type MemoryProject } from './data/memoryProjects'
import { listStores, loadStore, type StoreContents } from './data/stores'
import { useMemoryDialogStore } from './memoryDialogStore'

export function memoryClient(scope: WorkspaceResourceScope): MemoryClient {
  return { request: (method, params, timeoutMs) => requestWorkspaceResource(scope, method, params, timeoutMs) }
}

export function onConfigRegion(pattern: RegExp, listener: (connectionKey?: string) => void): () => void {
  return window.api.appServer.onNotificationRaw(({ method, params, connectionKey }) => {
    if (method !== 'config/changed') return
    const { regions } = params as { regions?: string[] }
    if (regions?.some((region) => pattern.test(region))) listener(connectionKey)
  })
}

const MEMORY_REGION = /^memory$/i

export interface ProjectMemory {
  status: 'ready' | 'error'
  stores: StoreContents[]
  runs: DreamsRunState[]
}

export interface ProjectMemories {
  values: ReadonlyMap<string, ProjectMemory>
  reload(key?: string): void
}

async function loadProjectMemory({ foreground, readsPersonal, dreams, scope }: MemoryProject): Promise<ProjectMemory> {
  const client = memoryClient(scope)
  const fs = appServerFs(client)
  const [stores, runs] = await Promise.all([
    listStores(client).then((listed) => Promise.all(listed
      .filter(({ kind }) => readsPersonal || kind !== 'personal')
      .map((store) => loadStore(fs, store, foreground)))),
    dreams ? client.request('dreams/list', {}).then((result) => result.runs ?? [], () => []) : []
  ])
  return { status: 'ready', stores, runs }
}

export function useProjectMemories(projects: readonly MemoryProject[]): ProjectMemories {
  const [values, setValues] = useState<ReadonlyMap<string, ProjectMemory>>(() => new Map())
  const connected = useRef(new Map<string, MemoryProject>())
  const inflight = useRef(new Map<string, { again: boolean }>())
  connected.current = new Map(projects.map((project) => [project.key, project]))
  const signature = JSON.stringify([...connected.current].map(([key, project]) => [key, connectionSignature(project)]))

  const load = useCallback(async (key: string): Promise<void> => {
    const running = inflight.current.get(key)
    if (running) {
      running.again = true
      return
    }
    const project = connected.current.get(key)
    if (!project) return
    const marker = { again: false }
    inflight.current.set(key, marker)
    const settle = (value: ProjectMemory): void => {
      const current = connected.current.get(key)
      if (current && connectionSignature(current) === connectionSignature(project)) {
        setValues((previous) => new Map(previous).set(key, value))
      }
    }
    try {
      settle(await loadProjectMemory(project))
    } catch (error) {
      console.error('Loading memory failed:', errorMessage(error))
      settle({ status: 'error', stores: [], runs: [] })
    } finally {
      inflight.current.delete(key)
      if (marker.again) void load(key)
    }
  }, [])

  const reload = useCallback((key?: string): void => {
    for (const target of key ? [key] : connected.current.keys()) void load(target)
  }, [load])

  const loadedSignatures = useRef(new Map<string, string>())
  useEffect(() => {
    for (const [key, project] of connected.current) {
      const next = connectionSignature(project)
      if (loadedSignatures.current.get(key) === next) continue
      loadedSignatures.current.set(key, next)
      void load(key)
    }
    for (const key of loadedSignatures.current.keys()) {
      if (!connected.current.has(key)) loadedSignatures.current.delete(key)
    }
  }, [signature, load])

  useEffect(() => onConfigRegion(MEMORY_REGION, (connectionKey) => {
    for (const [key, { scope }] of connected.current) if (!connectionKey || scope.connectionKey === connectionKey) void load(key)
  }), [load])

  useEffect(() => useMemoryDialogStore.subscribe((state, previous) => {
    if (state.deletions !== previous.deletions) reload()
  }), [reload])

  return { values, reload }
}

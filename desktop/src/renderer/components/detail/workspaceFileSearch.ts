import { useCallback, useEffect, useRef, useState } from 'react'
import { useDetailPanelStore } from '../../stores/detailPanelStore'

const MAX_FILE_LIST = 500

export interface WorkspaceFileEntry {
  name: string
  relativePath: string
  dir: string
}

type WorkspaceFilesLoadState = 'idle' | 'loading' | 'ok' | 'error'

export function useWorkspaceFiles(workspacePath: string | null | undefined, enabled = true): {
  loadState: WorkspaceFilesLoadState
  files: WorkspaceFileEntry[]
  reload: () => void
} {
  const [loadState, setLoadState] = useState<WorkspaceFilesLoadState>('idle')
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([])
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadRef = useRef<() => void>(() => undefined)

  const load = useCallback(async (): Promise<void> => {
    if (!workspacePath || !enabled) return
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
    setLoadState('loading')
    try {
      const response = await window.api.workspace.viewer.listFiles({ workspacePath, query: '', limit: MAX_FILE_LIST })
      setFiles(response.files)
      const building = response.indexStatus === 'building'
      setLoadState(building && response.files.length === 0 ? 'loading' : 'ok')
      if (building) pollTimerRef.current = setTimeout(() => loadRef.current(), response.files.length === 0 ? 1500 : 2500)
    } catch {
      setLoadState('error')
    }
  }, [enabled, workspacePath])
  loadRef.current = () => { void load() }

  useEffect(() => {
    void load()
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [load])

  return { loadState, files, reload: loadRef.current }
}

export async function openWorkspaceFile({ workspacePath, threadId, relativePath, replaceTabId }: {
  workspacePath: string
  threadId: string
  relativePath: string
  replaceTabId?: string
}): Promise<void> {
  const absolutePath = `${workspacePath.replace(/\\/g, '/')}/${relativePath}`
  const classified = await window.api.workspace.viewer.classify({ absolutePath })
  const viewer = useDetailPanelStore.getState()
  const tabId = viewer.openFile({
    threadId,
    absolutePath,
    relativePath,
    contentClass: classified.contentClass,
    sizeBytes: classified.sizeBytes,
    replaceTabId
  })
  viewer.setActiveViewerTab(tabId)
  viewer.setDetailPanelVisible(true)
}

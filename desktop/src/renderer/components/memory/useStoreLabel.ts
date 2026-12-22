import { useT } from '../../contexts/LocaleContext'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { MemoryStore } from './data/stores'

export function useStoreLabel(): (store: MemoryStore) => string {
  const t = useT()
  const workspaceName = useWorkspaceProjectsStore((state) => state.projects.find((project) => project.state === 'foreground')?.name)
  return (store) => {
    if (store.kind === 'workspace') return workspaceName ? t('memory.store.workspaceNamed', { name: workspaceName }) : t('memory.store.workspace')
    return store.kind === 'personal' ? t('memory.store.personal') : store.displayName
  }
}

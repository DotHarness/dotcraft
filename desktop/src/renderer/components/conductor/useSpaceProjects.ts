import { useMemo } from 'react'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useT } from '../../contexts/LocaleContext'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { conductorProjectId } from './conductorThread'

export function useSpaceProjects(): (record: OwnedThreadRecord) => string {
  const t = useT()
  const projects = useWorkspaceProjectsStore((state) => state.projects)
  const chat = useWorkspaceProjectsStore((state) => state.chat)
  return useMemo(() => {
    const names = new Map(projects.map((project) => [conductorProjectId(project), project.name]))
    if (chat) names.set(conductorProjectId(chat), t('conductor.space.chats'))
    return (record) => record.scope!.projectIds.map((id) => names.get(id) ?? id).join(' · ') || t('conductor.space.noProjects')
  }, [projects, chat, t])
}

import { useMemo } from 'react'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { useT } from '../../contexts/LocaleContext'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { conductorProjectId } from './conductorThread'

interface SpaceProjectItem {
  id: string
  name: string
  project?: WorkspaceProjectSummary
}

export function useSpaceProjects(record: OwnedThreadRecord): SpaceProjectItem[] {
  const t = useT()
  const projects = useWorkspaceProjectsStore((state) => state.projects)
  const chat = useWorkspaceProjectsStore((state) => state.chat)
  const projectIds = record.scope!.projectIds
  return useMemo(() => {
    const byId = new Map<string, SpaceProjectItem>(
      projects.map((project) => {
        const id = conductorProjectId(project)
        return [id, { id, name: project.name, project }]
      })
    )
    if (chat) {
      const id = conductorProjectId(chat)
      byId.set(id, { id, name: t('conductor.space.chats'), project: chat })
    }
    return projectIds.map((id) => byId.get(id) ?? { id, name: id })
  }, [projects, chat, t, projectIds])
}

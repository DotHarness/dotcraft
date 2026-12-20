import { useContext, useMemo, type ReactNode } from 'react'
import { isAllProjectsConductor } from '../../../shared/ownedThreads'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { ConversationTurn } from '../../types/conversation'
import { ImageReadScopeContext, type ReportImageSource } from '../conversation/imagePreview/galleryImages'
import { useConductorByThread } from './conductorThread'

export function ReportReplyImages({ turn, children }: { turn: ConversationTurn; children: ReactNode }): JSX.Element {
  const parent = useContext(ImageReadScopeContext)
  const conductor = useConductorByThread(turn.threadId)
  const chats = useLinkedChats(conductor?.threadId)
  const projects = useWorkspaceProjectsStore(state => state.projects)
  const scope = useMemo(() => {
    if (!conductor || !parent) return parent
    const reporters = new Set(turn.items.flatMap(item =>
      item.type === 'userMessage' && item.triggerKind === 'thread' && item.triggerStatus && item.triggerRefId
        ? [item.triggerRefId] : []))
    const reportSources: ReportImageSource[] = []
    for (const chat of chats) {
      if (!reporters.has(chat.threadId)) continue
      if (!isAllProjectsConductor(conductor) && !conductor.scope?.projectIds.includes(chat.projectId)) continue
      const project = projects.find(candidate => candidate.projectId === chat.projectId)
      if (project?.kind !== 'local' || !project.connectionKey || !project.connectionId ||
        (project.state !== 'foreground' && project.state !== 'secondary')) continue
      const roots = [project.primaryFolder ?? project.path, ...(project.secondaryFolders ?? [])]
      if (chat.git?.worktreePath) roots.push(chat.git.worktreePath)
      reportSources.push({
        roots, workspacePath: chat.workspacePath, threadId: chat.threadId, projectId: chat.projectId,
        source: { connectionKey: project.connectionKey, connectionId: project.connectionId }
      })
    }
    return reportSources.length ? { ...parent, reportSources } : parent
  }, [parent, conductor, chats, projects, turn.items])
  return <ImageReadScopeContext.Provider value={scope}>{children}</ImageReadScopeContext.Provider>
}

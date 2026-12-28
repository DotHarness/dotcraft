import { useEffect, useMemo, useState, type DragEvent, type RefObject } from 'react'
import { sidebarSectionItemKey } from '../../../shared/sidebarSections'
import { isRemoteProjectKey, sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useConnectionStore } from '../../stores/connectionStore'
import { getThreadConnection } from '../../stores/threadConnectionStore'
import { useThreadStore } from '../../stores/threadStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { ThreadSummary } from '../../types/thread'
import { THREAD_DRAG_MIME, mentionedThreadIds, threadMentionTitle } from '../../utils/threadReferences'
import { threadMentionProjects } from '../../utils/composerMentions'
import { visibleProjectThreads } from '../sidebar/projectThreads'
import type { RichInputAreaHandle } from './RichInputArea'
import { useComposerBrowserMentions } from './useComposerBrowserMentions'
import { useComposerPluginMentions } from './useComposerPluginMentions'
import { useComposerProjectMentions } from './useComposerProjectMentions'

export interface ThreadMentionSource {
  excludedThreadIds: () => string[]
  onSelect: (thread: ThreadSummary, projectId: string) => void
  sourceProjectId: string
  parentThreadId: string | null
}

function findDroppedThread(key: string, sourceProjectId: string) {
  const { projects, chat } = useWorkspaceProjectsStore.getState()
  const { threadList, threadListProjectKey } = useThreadStore.getState()
  const sources = threadMentionProjects({ projects, chat, sourceProjectId, threadList, threadListProjectKey })
  for (const { projectId, threads } of sources) {
    const thread = visibleProjectThreads(threads).find(({ id }) =>
      sidebarSectionItemKey({ kind: 'thread', projectKey: projectId, threadId: id }) === key)
    if (thread) return { thread, projectId }
  }
}

export function useComposerMentions(
  threadId: string | null,
  richRef: RefObject<RichInputAreaHandle | null>,
  remoteWorkspace: boolean,
  conductor = false
) {
  const [query, setQuery] = useState<string | null>(null)
  const foregroundProjectId = useWorkspaceProjectsStore((s) => s.foregroundProjectId)
  const connectionKey = useConnectionStore((s) => s.connectionKey)
  const retained = threadId ? getThreadConnection(threadId) : undefined
  const sourceProjectId = retained?.connectionKey ?? connectionKey ?? foregroundProjectId
  const remoteProject = isRemoteProjectKey(sourceProjectId)
  const remote = remoteWorkspace || remoteProject
  const capabilities = useConnectionStore((s) => s.capabilities)
  const [toolBinding, setToolBinding] = useState<{ threadId: string; bound: boolean } | null>(null)

  useEffect(() => {
    if (!threadId) return
    let current = true
    void window.api.appServer.hasDesktopThreadTools(threadId).then((bound) => {
      if (current) setToolBinding({ threadId, bound })
    })
    return () => { current = false }
  }, [capabilities, threadId])

  const toolsBound = threadId === null || (toolBinding?.threadId === threadId && toolBinding.bound)
  const canReference = toolsBound && (!remoteWorkspace || remoteProject)
  const threadReferences = useMemo(() => {
    const referenceProject = (projectId: string) => sameWorkspaceProjectKey(sourceProjectId, projectId) ? undefined : projectId
    const excludedThreadIds = (): string[] => [
      ...(threadId ? [threadId] : []),
      ...mentionedThreadIds(richRef.current?.getSegments() ?? [])
    ]
    const mentions: ThreadMentionSource | undefined = canReference
      ? {
          sourceProjectId,
          parentThreadId: threadId,
          excludedThreadIds,
          onSelect: (thread, projectId) => {
            richRef.current?.insertThreadTag(thread.id, threadMentionTitle(thread), referenceProject(projectId))
          }
        }
      : undefined
    return {
      mentions,
      isThreadDrag: (event: DragEvent) => event.dataTransfer.types.includes(THREAD_DRAG_MIME),
      drop: (event: DragEvent) => {
        if (!mentions) return
        const found = findDroppedThread(event.dataTransfer.getData(THREAD_DRAG_MIME), sourceProjectId)
        if (!found || excludedThreadIds().includes(found.thread.id)) return
        richRef.current?.insertThreadTagAtSelection(found.thread.id, threadMentionTitle(found.thread), referenceProject(found.projectId))
      }
    }
  }, [canReference, richRef, sourceProjectId, threadId])

  const projectMentions = useComposerProjectMentions(conductor && !remote && canReference, richRef)
  const browserMentions = useComposerBrowserMentions(richRef)
  const pluginMentions = useComposerPluginMentions(richRef)
  const enabled = !remote || canReference
  return {
    threadReferences,
    onAtQuery: enabled ? setQuery : undefined,
    popover: {
      query: query ?? '',
      visible: enabled && query !== null,
      onSelect: (path: string) => richRef.current?.insertFileTag(path),
      onComplete: (value: string) => richRef.current?.completeAtQuery(value),
      onDismiss: () => setQuery(null),
      disableFileMentions: conductor || remote,
      threadMentions: threadReferences.mentions,
      projectMentions,
      browserMentions: remote ? undefined : browserMentions,
      pluginMentions: remote ? undefined : pluginMentions
    }
  }
}

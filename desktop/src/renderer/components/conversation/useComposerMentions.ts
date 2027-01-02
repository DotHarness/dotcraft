import { useEffect, useMemo, useState, type DragEvent, type RefObject } from 'react'
import { sidebarSectionItemKey } from '../../../shared/sidebarSections'
import { isRemoteProjectKey, sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useConnectionStore } from '../../stores/connectionStore'
import { getThreadConnection } from '../../stores/threadConnectionStore'
import { useThreadStore } from '../../stores/threadStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { ThreadSummary } from '../../types/thread'
import { THREAD_DRAG_MIME, threadMentionKey, threadMentionsByKey, threadMentionTitle } from '../../utils/threadReferences'
import { threadMentionProjects } from '../../utils/composerMentions'
import { visibleProjectThreads } from '../sidebar/projectThreads'
import type { RichInputAreaHandle } from './RichInputArea'
import { useComposerAppMentions } from './useComposerAppMentions'
import { useComposerBrowserMentions } from './useComposerBrowserMentions'
import { useComposerPluginMentions } from './useComposerPluginMentions'
import { useComposerProjectMentions } from './useComposerProjectMentions'

export interface ThreadMentionSource {
  excludedThreadKeys: () => string[]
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
  const foreground = connectionKey ?? foregroundProjectId
  const sourceProjectId = retained?.connectionKey ?? foreground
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
    const referenceProject = (projectId: string) =>
      sameWorkspaceProjectKey(sourceProjectId, projectId) && sameWorkspaceProjectKey(foreground, projectId)
        ? undefined
        : projectId
    const excludedThreadKeys = (): string[] => [
      ...(threadId ? [threadMentionKey(sourceProjectId, threadId)] : []),
      ...threadMentionsByKey(richRef.current?.getSegments() ?? [], sourceProjectId).keys()
    ]
    const mentions: ThreadMentionSource | undefined = canReference
      ? {
          sourceProjectId,
          parentThreadId: threadId,
          excludedThreadKeys,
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
        if (!found || excludedThreadKeys().includes(threadMentionKey(found.projectId, found.thread.id))) return
        richRef.current?.insertThreadTagAtSelection(found.thread.id, threadMentionTitle(found.thread), referenceProject(found.projectId))
      }
    }
  }, [canReference, foreground, richRef, sourceProjectId, threadId])

  const projectMentions = useComposerProjectMentions(conductor && !remote && canReference, richRef)
  const browserMentions = useComposerBrowserMentions(threadId, sourceProjectId, richRef)
  const pluginMentions = useComposerPluginMentions(richRef)
  const appMentions = useComposerAppMentions(richRef, browserMentions?.browsers)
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
      pluginMentions: remote ? undefined : pluginMentions,
      appMentions: remote ? undefined : appMentions
    }
  }
}

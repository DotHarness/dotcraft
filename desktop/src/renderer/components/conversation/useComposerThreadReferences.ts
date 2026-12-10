import { useEffect, useMemo, useState, type DragEvent, type RefObject } from 'react'
import { useConnectionStore } from '../../stores/connectionStore'
import { useThreadStore } from '../../stores/threadStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import type { ThreadSummary } from '../../types/thread'
import { THREAD_DRAG_MIME, mentionedThreadIds, threadMentionTitle } from '../../utils/threadReferences'
import { projectIdentity } from '../sidebar/projectThreads'
import type { RichInputAreaHandle } from './RichInputArea'

export interface ThreadMentionSource {
  excludedThreadIds: () => string[]
  onSelect: (thread: ThreadSummary, projectId?: string) => void
  crossProject?: boolean
  parentThreadId?: string | null
}

export interface ComposerThreadReferences {
  mentions?: ThreadMentionSource
  isThreadDrag: (event: DragEvent) => boolean
  drop: (event: DragEvent) => void
}

export interface UseComposerThreadReferencesOptions {
  crossProject?: boolean
}

function findDroppedThread(
  droppedId: string,
  crossProject: boolean
): { thread: ThreadSummary; projectId?: string } | null {
  if (crossProject) {
    const { projects, chat } = useWorkspaceProjectsStore.getState()
    const sources = chat ? [...projects, chat] : projects
    for (const project of sources) {
      const match = (project.threads as ThreadSummary[] | undefined)?.find((candidate) => candidate?.id === droppedId)
      if (match) return { thread: match, projectId: projectIdentity(project) }
    }
  }
  const local = useThreadStore.getState().threadList.find((candidate) => candidate.id === droppedId)
  return local ? { thread: local } : null
}

/** `threadId` is null until the composer's thread exists; starting a thread always declares the tools. */
export function useComposerThreadReferences(
  threadId: string | null,
  richRef: RefObject<RichInputAreaHandle | null>,
  options: UseComposerThreadReferencesOptions = {}
): ComposerThreadReferences {
  const crossProject = options.crossProject === true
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

  const toolsBound = toolBinding?.threadId === threadId && toolBinding.bound
  return useMemo(() => {
    const excludedThreadIds = (): string[] => [
      ...(threadId ? [threadId] : []),
      ...mentionedThreadIds(richRef.current?.getSegments() ?? [])
    ]
    const mentions: ThreadMentionSource | undefined = threadId == null || toolsBound
      ? {
          excludedThreadIds,
          onSelect: (thread: ThreadSummary, projectId?: string) => {
            richRef.current?.insertThreadTag(thread.id, threadMentionTitle(thread), projectId)
          },
          ...(crossProject ? { crossProject: true, parentThreadId: threadId } : {})
        }
      : undefined
    return {
      mentions,
      isThreadDrag: (event: DragEvent) => event.dataTransfer.types.includes(THREAD_DRAG_MIME),
      drop: (event: DragEvent) => {
        const droppedId = event.dataTransfer.getData(THREAD_DRAG_MIME)
        const found = findDroppedThread(droppedId, crossProject)
        if (!mentions || !found || excludedThreadIds().includes(found.thread.id)) return
        richRef.current?.insertThreadTagAtSelection(found.thread.id, threadMentionTitle(found.thread), found.projectId)
      }
    }
  }, [crossProject, richRef, threadId, toolsBound])
}

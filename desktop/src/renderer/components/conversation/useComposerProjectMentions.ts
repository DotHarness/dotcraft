import { useMemo, type RefObject } from 'react'
import type { ProjectMentionItem } from '../../utils/conductorMentions'
import { mentionedProjectIds } from '../../utils/projectReferences'
import type { RichInputAreaHandle } from './RichInputArea'

export interface ProjectMentionSource {
  excludedProjectIds: () => string[]
  onSelect: (project: ProjectMentionItem) => void
}

export function useComposerProjectMentions(
  enabled: boolean,
  richRef: RefObject<RichInputAreaHandle | null>
): ProjectMentionSource | undefined {
  return useMemo(() => {
    if (!enabled) return undefined
    return {
      excludedProjectIds: () => mentionedProjectIds(richRef.current?.getSegments() ?? []),
      onSelect: (project: ProjectMentionItem) => {
        richRef.current?.insertProjectTag(project.projectId, project.name)
      }
    }
  }, [enabled, richRef])
}

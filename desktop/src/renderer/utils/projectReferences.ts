import type { ThreadReferencesContext } from '../../shared/composerContext'
import type { WorkspaceProjectKind } from '../../shared/workspaceProjects'
import type { ComposerDraftSegment } from '../types/composerDraft'

const PROJECT_MENTION_PATTERN = /\[@((?:\\.|[^\\\]])*)\]\(project:\/\/([^)\s]+)\)/g

export type ProjectMentionSegment = Extract<ComposerDraftSegment, { type: 'project' }>

export interface ProjectReferenceContextItem {
  project: string
  name: string
  kind?: WorkspaceProjectKind
  running?: boolean
}

function decodeUriPart(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function formatProjectMention(projectId: string, name: string): string {
  const escaped = name.replaceAll('\\', '\\\\').replaceAll(']', '\\]')
  return `[@${escaped}](project://${encodeURIComponent(projectId)})`
}

export function splitProjectMentions(text: string): Array<{ type: 'text'; value: string } | ProjectMentionSegment> {
  const out: Array<{ type: 'text'; value: string } | ProjectMentionSegment> = []
  let cursor = 0
  for (const match of text.matchAll(PROJECT_MENTION_PATTERN)) {
    if (match.index > cursor) out.push({ type: 'text', value: text.slice(cursor, match.index) })
    out.push({ type: 'project', projectId: decodeUriPart(match[2]!), name: match[1]!.replace(/\\(.)/g, '$1') })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) out.push({ type: 'text', value: text.slice(cursor) })
  return out
}

export function mentionedProjects(segments: ComposerDraftSegment[]): Array<{ projectId: string; name: string }> {
  const seen = new Map<string, { projectId: string; name: string }>()
  for (const segment of segments) {
    if (segment.type !== 'project') continue
    if (!seen.has(segment.projectId)) {
      seen.set(segment.projectId, { projectId: segment.projectId, name: segment.name })
    }
  }
  return [...seen.values()]
}

export function mentionedProjectIds(segments: ComposerDraftSegment[]): string[] {
  return mentionedProjects(segments).map((ref) => ref.projectId)
}

export function buildProjectReferencesContext(projects: ReadonlyArray<ProjectReferenceContextItem>): ThreadReferencesContext {
  return {
    id: crypto.randomUUID(),
    kind: 'threadReferences',
    text: [
      '## Referenced projects in DotCraft:',
      'These are exact DotCraft projects mentioned by the user. Use each `project` id when calling `CreateThread`, `ListThreads`, or other Desktop project tools.',
      JSON.stringify(projects)
    ].join('\n')
  }
}

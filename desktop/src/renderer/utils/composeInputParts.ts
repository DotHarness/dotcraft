import type { ComposerContextRecord } from '../../shared/composerContext'
import { formatMessageComments, isLineCommentContext } from '../../shared/messageComments'
import type { ComposerDraftSegment } from '../types/composerDraft'
import type { ComposerFileAttachment, ImageAttachment, InputPart } from '../types/conversation'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { projectIdentity } from '../components/sidebar/projectThreads'
import { stringifyComposerDraftSegments } from '../components/conversation/richInputSerialization'
import { useConnectionStore } from '../stores/connectionStore'
import { getThreadConnection } from '../stores/threadConnectionStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { buildThreadReferencesContext, formatThreadMention, threadMentionKey, threadMentionsByKey } from './threadReferences'
import { buildProjectReferencesContext, formatProjectMention, mentionedProjects, type ProjectReferenceContextItem } from './projectReferences'
import { appMentionPath } from '../../shared/desktopApps'
import { browserMentionName, browserMentionPath } from './browserMentions'
import { pluginMentionPath } from './pluginMentions'

interface BuildComposerInputPartsArgs {
  text: string
  threadId?: string
  contexts?: ComposerContextRecord[]
  segments?: ComposerDraftSegment[]
  files?: ComposerFileAttachment[]
  images?: ImageAttachment[]
}

interface BuildComposerInputPartsResult {
  inputParts: InputPart[]
  visibleText: string
  bodyText: string
}

function normalizeSegments(text: string, segments?: ComposerDraftSegment[]): ComposerDraftSegment[] {
  if (Array.isArray(segments) && segments.length > 0) return segments
  if (text.length === 0) return []
  return [{ type: 'text', value: text }]
}

function segmentsToInputParts(segments: ComposerDraftSegment[]): InputPart[] {
  return segments.flatMap<InputPart>((segment): InputPart[] => {
    switch (segment.type) {
      case 'text':
        return segment.value.length > 0 ? [{ type: 'text', text: segment.value } satisfies InputPart] : []
      case 'file':
        return [{ type: 'fileRef', path: segment.relativePath, displayPath: segment.relativePath } satisfies InputPart]
      case 'skill':
        return segment.skillName.trim().length > 0
          ? [{ type: 'skillRef', name: segment.skillName.trim() } satisfies InputPart]
          : []
      case 'thread':
        return [{ type: 'text', text: formatThreadMention(segment.threadId, segment.title, segment.projectId) } satisfies InputPart]
      case 'project':
        return [{ type: 'text', text: formatProjectMention(segment.projectId, segment.name) } satisfies InputPart]
      case 'browser':
      case 'browserTab':
        return [{ type: 'mentionRef', name: browserMentionName(segment), path: browserMentionPath(segment) } satisfies InputPart]
      case 'plugin':
        return [{ type: 'mentionRef', name: segment.name, path: pluginMentionPath(segment.pluginKey) } satisfies InputPart]
      case 'app':
        return [{ type: 'mentionRef', name: segment.name, path: appMentionPath(segment.appId) } satisfies InputPart]
      default:
        return []
    }
  })
}

export function buildComposerInputParts({
  text,
  threadId,
  segments,
  files = [],
  contexts = [],
  images = []
}: BuildComposerInputPartsArgs): BuildComposerInputPartsResult {
  const normalizedSegments = normalizeSegments(text, segments)
  const bodyText = stringifyComposerDraftSegments(normalizedSegments).trim()
  const inputParts: InputPart[] = []
  const normalizedFiles = files
    .map((file) => file.path.trim())
    .filter((path) => path.length > 0)

  normalizedFiles.forEach((path, index) => {
    inputParts.push({
      type: 'fileRef',
      path,
      displayPath: path
    })
    if (index < normalizedFiles.length - 1) {
      inputParts.push({ type: 'text', text: '\n' })
    }
  })

  if (normalizedFiles.length > 0 && normalizedSegments.length > 0) {
    inputParts.push({ type: 'text', text: '\n\n' })
  }

  for (const context of contexts) {
    if (isLineCommentContext(context)) continue
    const persisted = context.kind === 'pageReference' && context.image
      ? { ...context, image: { tempPath: context.image.tempPath, mimeType: context.image.mimeType, fileName: context.image.fileName } }
      : context
    inputParts.push({ type: 'contextRef', context: persisted })
  }
  const threadRefs = threadReferencesForInput(normalizedSegments, threadId)
  if (threadRefs) inputParts.push({ type: 'contextRef', context: threadRefs })
  const projectRefs = enrichProjectReferences(mentionedProjects(normalizedSegments))
  if (projectRefs.length > 0) {
    inputParts.push({ type: 'contextRef', context: buildProjectReferencesContext(projectRefs) })
  }
  inputParts.push(...segmentsToInputParts(normalizedSegments))
  const comments = contexts.filter(isLineCommentContext)
  if (comments.length > 0) {
    const separator = inputParts.some((part) => part.type !== 'contextRef') ? '\n\n' : ''
    inputParts.push({ type: 'text', text: `${separator}${formatMessageComments(comments)}` })
  }

  for (const image of images) {
    inputParts.push({
      type: 'localImage',
      path: image.tempPath,
      mimeType: image.mimeType,
      fileName: image.fileName
    })
  }

  return {
    inputParts,
    bodyText,
    visibleText: buildVisibleText(files, bodyText)
  }
}

export function threadReferencesForInput(segments: ComposerDraftSegment[], threadId?: string) {
  const retained = threadId ? getThreadConnection(threadId) : undefined
  const source = retained?.connectionKey ?? useConnectionStore.getState().connectionKey ?? useWorkspaceProjectsStore.getState().foregroundProjectId
  const refs = threadMentionsByKey(segments, source)
  if (threadId) refs.delete(threadMentionKey(source, threadId))
  return refs.size ? buildThreadReferencesContext([...refs.values()]) : undefined
}

export function enrichProjectReferences(
  references: ReadonlyArray<{ projectId: string; name: string }>
): ProjectReferenceContextItem[] {
  if (references.length === 0) return []
  const { projects, chat } = useWorkspaceProjectsStore.getState()
  const known = chat ? [...projects, chat] : projects
  return references.map((ref) => {
    const key = normalizeWorkspaceProjectKey(ref.projectId)
    const match = known.find((candidate) => normalizeWorkspaceProjectKey(projectIdentity(candidate)) === key)
    return match
      ? {
          project: ref.projectId,
          name: ref.name,
          kind: match.kind ?? 'local',
          running: match.running || match.state === 'foreground' || match.state === 'secondary'
        }
      : { project: ref.projectId, name: ref.name }
  })
}

function buildVisibleText(files: ComposerFileAttachment[], bodyText: string): string {
  const fileRefs = files
    .map((file) => file.path.trim())
    .filter((path) => path.length > 0)
    .map((path) => `@${path}`)

  if (fileRefs.length === 0) return bodyText
  const fileBlock = fileRefs.join('\n')
  return bodyText.length > 0 ? `${fileBlock}\n\n${bodyText}` : fileBlock
}

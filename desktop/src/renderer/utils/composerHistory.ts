import type { ComposerContextRecord } from '../../shared/composerContext'
import type { ComposerDraftSegment } from '../types/composerDraft'
import type { ComposerFileAttachment, ImageAttachment, InputPart, ConversationItem, ConversationTurn, QueuedTurnInput } from '../types/conversation'
import { stringifyComposerDraftSegments } from '../components/conversation/richInputSerialization'
import { splitMessageComments } from '../../shared/messageComments'
import { projectInputParts } from './inputPresentation'
import { splitProjectMentions } from './projectReferences'
import { splitThreadMentions } from './threadReferences'
import { appMentionFromPath } from './appMentions'
import { browserMentionFromPath } from './browserMentions'
import { pluginKeyFromMentionPath } from './pluginMentions'
import { loadLocalImageDataUrl } from '../components/conversation/imagePreview/galleryImages'
import { isVisibleUserMessage } from './visibleUserMessage'
import { parseAsyncQuestionReply } from './asyncQuestions'
export interface ComposerHistoryEntry {
  clientUserMessageId?: string
  text: string
  segments: ComposerDraftSegment[]
  contexts?: ComposerContextRecord[]
  images?: ImageAttachment[]
}
export interface ComposerDraftSnapshot extends ComposerHistoryEntry {
  files: ComposerFileAttachment[]
  images: ImageAttachment[]
}
export function buildComposerHistory(turns: ConversationTurn[], threadId: string): ComposerHistoryEntry[] {
  const entries: ComposerHistoryEntry[] = []
  for (const turn of turns) {
    if (turn.threadId !== threadId) continue
    for (const item of turn.items) {
      const entry = userItemToComposerHistoryEntry(item)
      if (entry) entries.push(entry)
    }
  }
  return entries
}

function userItemToComposerHistoryEntry(item: ConversationItem): ComposerHistoryEntry | null {
  if (!isVisibleUserMessage(item) || parseAsyncQuestionReply(item.text)) return null
  const text = item.text ?? ''

  const inputParts = item.nativeInputParts
  if (inputParts && inputParts.length > 0) {
    const projected = projectInputParts(inputParts)
    const segments = inputPartsToComposerSegments(projected.parts)
    const serialized = stringifyComposerDraftSegments(segments).trim()
    if (serialized.length === 0 && projected.contexts.length === 0 && projected.images.length === 0 && projected.imageDataUrls.length === 0 && projected.imageRefs.length === 0) return null
    return {
      text: serialized,
      contexts: projected.contexts,
      images: projected.images.map((image) => ({ source: 'host', tempPath: image.path, dataUrl: '', mimeType: image.mimeType ?? 'image/png', fileName: image.fileName ?? fileNameFromPath(image.path) })),
      segments
    }
  }

  const sent = splitMessageComments(text)
  if (!sent.text.trim() && sent.comments.length === 0) return null
  return { text: sent.text, segments: [], contexts: sent.comments }
}

function inputPartsToComposerSegments(parts: InputPart[]): ComposerDraftSegment[] {
  const segments: ComposerDraftSegment[] = []
  for (const part of parts) {
    switch (part.type) {
      case 'text':
        for (const piece of splitThreadMentions(part.text)) {
          if (piece.type === 'thread') {
            segments.push(piece)
            continue
          }
          for (const sub of splitProjectMentions(piece.value)) {
            if (sub.type === 'project') segments.push(sub)
            else pushComposerTextSegment(segments, sub.value)
          }
        }
        break
      case 'fileRef':
        segments.push({ type: 'file', relativePath: part.path })
        break
      case 'skillRef':
        if (part.name.trim().length > 0) {
          segments.push({ type: 'skill', skillName: part.name.trim() })
        }
        break
      case 'mentionRef': {
        const mention = browserMentionFromPath(part.path, part.name) ?? appMentionFromPath(part.path, part.name)
        if (mention) {
          segments.push(mention)
        } else {
          const pluginKey = pluginKeyFromMentionPath(part.path)
          if (pluginKey) segments.push({ type: 'plugin', pluginKey, name: part.name })
        }
        break
      }
      default:
        break
    }
  }
  return segments
}

export async function queuedInputToComposerDraft(item: QueuedTurnInput): Promise<ComposerDraftSnapshot> {
  const parts = item.nativeInputParts?.length
    ? item.nativeInputParts
    : null

  if (!parts) {
    if (!item.displayText) throw new Error('Queued message has no editable content.')
    const sent = splitMessageComments(item.displayText)
    return {
      clientUserMessageId: item.clientUserMessageId,
      text: sent.text,
      contexts: sent.comments,
      segments: sent.text ? [{ type: 'text', value: sent.text }] : [],
      files: [],
      images: []
    }
  }

  if (parts.some((part) => part.type === 'image')) {
    throw new Error('Remote image inputs cannot be restored in the composer.')
  }

  const projected = projectInputParts(parts)
  const segments = inputPartsToComposerSegments(projected.parts)
  const images: ImageAttachment[] = []
  for (const context of projected.contexts) {
    if (context.kind !== 'pageReference' || !context.image) continue
    const dataUrl = await loadLocalImageDataUrl(context.image.tempPath, item.threadId).catch(() => '')
    context.image = { ...context.image, dataUrl, source: 'host' }
  }
  for (const part of parts) {
    if (part.type !== 'localImage') continue
    const dataUrl = await loadLocalImageDataUrl(part.path, item.threadId).catch(() => '')
    images.push({ source: 'host', tempPath: part.path, dataUrl, fileName: part.fileName || fileNameFromPath(part.path), mimeType: part.mimeType || mimeTypeFromDataUrl(dataUrl) || 'image/png' })
  }

  return {
    clientUserMessageId: item.clientUserMessageId,
    contexts: projected.contexts,
    text: stringifyComposerDraftSegments(segments),
    segments,
    files: [],
    images
  }
}

function fileNameFromPath(path: string): string {
  return path.split(/[/\\]/).pop() || path
}

function mimeTypeFromDataUrl(dataUrl: string): string | null {
  const match = /^data:([^;,]+)[;,]/i.exec(dataUrl)
  return match?.[1] ?? null
}

function pushComposerTextSegment(segments: ComposerDraftSegment[], value: string): void {
  if (value.length === 0) return
  const previous = segments[segments.length - 1]
  if (previous?.type === 'text') {
    previous.value += value
    return
  }
  segments.push({ type: 'text', value })
}

export function linearLengthOfComposerEntry(entry: ComposerHistoryEntry): number {
  if (entry.segments.length === 0) return entry.text.length
  return entry.segments.reduce((total, segment) => {
    if (segment.type === 'text') return total + segment.value.length
    return total + 1
  }, 0)
}

import type { ComposerContextRecord } from '../../shared/composerContext'
import { splitMessageComments } from '../../shared/messageComments'
import type { ConversationItem, InputPart, ThreadImageRef, UserMessageImageRef } from '../types/conversation'

export function projectInputParts(input: InputPart[]): {
  parts: InputPart[]; contexts: ComposerContextRecord[]; images: UserMessageImageRef[]; imageDataUrls: string[]; imageRefs: ThreadImageRef[]
} {
  const contexts: ComposerContextRecord[] = []
  const images: UserMessageImageRef[] = []
  const imageDataUrls: string[] = []
  const imageRefs: ThreadImageRef[] = []
  const parts: InputPart[] = []
  for (const part of input) {
    if (part.type === 'contextRef') {
      // Thread references are rebuilt from the inline mentions on the next submission.
      if (part.context.kind !== 'threadReferences') contexts.push(structuredClone(part.context))
    }
    else if (part.type === 'localImage') images.push({ path: part.path, fileName: part.fileName, mimeType: part.mimeType })
    else if (part.type === 'image') {
      if (part.url) imageDataUrls.push(part.url)
      else if (part.imageRef) imageRefs.push(part.imageRef)
    }
    else if (part.type === 'text') {
      const split = splitMessageComments(part.text)
      if (split.comments.length === 0) parts.push(part)
      else {
        contexts.push(...split.comments)
        if (split.text.length > 0) parts.push({ ...part, text: split.text })
      }
    }
    else parts.push(part)
  }
  return { parts, contexts, images, imageDataUrls, imageRefs }
}

export function createOptimisticUserMessage(input: InputPart[], text: string, clientUserMessageId: string, sentAsGoal = false): ConversationItem {
  const projected = projectInputParts(input)
  const now = new Date().toISOString()
  return {
    id: `local-${clientUserMessageId}`, clientUserMessageId, type: 'userMessage', status: 'completed',
    text, nativeInputParts: input, images: projected.images,
    imageDataUrls: projected.imageDataUrls.length ? projected.imageDataUrls : undefined,
    sentAsGoal: sentAsGoal || undefined, createdAt: now, completedAt: now
  }
}

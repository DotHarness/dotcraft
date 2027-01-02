import { fromMarkdown } from 'mdast-util-from-markdown'
import { toString } from 'mdast-util-to-string'
import { splitMessageComments } from '../../shared/messageComments'
import { splitAssistantMessage } from '../components/conversation/assistantMessageSegments'
import { referenceBaseName } from '../components/conversation/fileRefIconDom'
import { parseUserMessageSegments, segmentsFromNativeInputParts } from '../components/conversation/parseUserMessageSegments'
import { repairStreamingMarkdown } from '../components/conversation/streamingMarkdown'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { parseAsyncQuestionReply } from '../utils/asyncQuestions'
import { browserMentionName } from '../utils/browserMentions'
import { projectInputParts } from '../utils/inputPresentation'
import { stripSystemReminderBlocks } from '../utils/systemReminderText'
import { isBackgroundTaskNotice, isSubAgentMailbox, isVisibleUserMessage } from '../utils/visibleUserMessage'
import { collectWebCitationSources, formatWebCitations, hasWebCitationMarkers } from '../utils/webCitations'
import { messageKey } from './conversationBlocks'
import type { FindSegment } from './types'

export function isResponseItem(item: ConversationItem): boolean {
  return item.type === 'agentMessage' || (item.type === 'userMessage' && item.deliveryMode === 'guidance'
    && !isBackgroundTaskNotice(item) && !isSubAgentMailbox(item) && item.triggerKind !== 'kickoff')
}

function userText(item: ConversationItem): string {
  const text = item.text ?? ''
  const replies = parseAsyncQuestionReply(text)
  if (replies) return replies.map(reply => reply.question + reply.answer).join('')
  const parts = item.nativeInputParts?.length
    ? segmentsFromNativeInputParts(projectInputParts(item.nativeInputParts).parts)
    : parseUserMessageSegments(splitMessageComments(stripSystemReminderBlocks(text)).text)
  return parts.map(part => {
    switch (part.type) {
      case 'text': return part.value.includes('<system-reminder>') ? stripSystemReminderBlocks(part.value) : part.value
      case 'fileRef': return referenceBaseName(part.relativePath)
      case 'urlRef': return part.label
      case 'skillRef': return part.skillName
      case 'threadRef': return '@' + part.title
      case 'projectRef': return '@' + part.name
      case 'browserRef': return browserMentionName(part.mention)
      case 'pluginRef':
      case 'appRef': return part.name
    }
  }).join('')
}

function assistantText(text: string, streaming: boolean): string[] {
  return splitAssistantMessage(text, { streaming, visualizations: streaming ? 'strip' : 'render' })
    .flatMap(segment => {
      if (segment.kind !== 'markdown') return []
      const markdown = streaming ? repairStreamingMarkdown(segment.text) : segment.text
      return [fromMarkdown(markdown).children.map(node => toString(node, { includeImageAlt: false })).join('\n')]
    })
}

const projected = new WeakMap<ConversationItem, string[]>()

export function messageSegments(
  turns: readonly ConversationTurn[],
  activeTurnId?: string | null,
  activeItemId?: string | null,
  streamingMessage?: string
): FindSegment[] {
  const segments: FindSegment[] = []
  turns.forEach((turn, index) => {
    for (const item of turn.items) {
      if (!isVisibleUserMessage(item) && !isResponseItem(item)) continue
      const live = turn.id === activeTurnId && item.status === 'streaming' && item.type === 'agentMessage'
        && item.id === activeItemId
      const text = (live ? streamingMessage : item.text) ?? ''
      const cites = item.type === 'agentMessage' && hasWebCitationMarkers(text)
      const cached = !live && !cites ? projected.get(item) : undefined
      const chunks = cached ?? (item.type === 'userMessage' ? [userText(item)] : assistantText(
        cites ? formatWebCitations(text, collectWebCitationSources(turns.slice(0, index + 1)), 'display', live) : text, live
      ))
      if (!cached && !live && !cites) projected.set(item, chunks)
      for (const chunk of chunks) {
        if (chunk.trim()) segments.push({
          key: messageKey(turn.id, item.id), message: { turnId: turn.id, itemId: item.id }, text: chunk
        })
      }
    }
  })
  return segments
}

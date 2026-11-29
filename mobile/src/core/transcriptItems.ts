import { isComplete, type HistoryItem, type HistoryTurn } from './history'
import { dividerOf, failureEntry, isWrapUp, originOf, threadActionOf } from './timelineMarkers'
import { baseName, entryId, imageUri, planEntry, str, subagentEndingEntry, toolEntry } from './transcriptTools'
import type { NoticeKind, TaskWake, TranscriptEntry } from './transcriptTypes'
import { splitMessageComments } from './messageComments'
import { userImages, userSegments } from './userSegments'
import { questionAnswersOf } from './questionAnswers'
import { questionReplyText } from './questionReplies'

interface ItemContext {
  result?: HistoryItem
  execution?: HistoryItem
  approval?: HistoryItem
  question?: HistoryItem
  turn?: HistoryTurn
  fallbackOrigin: string | null
  subagentWorking: boolean
}

export interface ItemProjection {
  entry?: TranscriptEntry
  heading?: string | null
  wake?: TaskWake
  wakeEntry?: TranscriptEntry
  action?: Extract<TranscriptEntry, { kind: 'threadAction' }>
}

const DONE = new Set(['completed', 'failed', 'cancelled'])

function approvalSubject(request: HistoryItem | undefined): string | undefined {
  if (!request) return undefined
  const payload = request.payload
  const type = str(payload.approvalType)
  if (type === 'shell') return str(payload.operation).split(/\r?\n/, 1)[0] || undefined
  if (type === 'file') return baseName(str(payload.target)) || undefined
  return str(payload.targetLabel) || str(payload.target) || str(payload.operation) || undefined
}

const DECISION_NOTICE: Record<string, NoticeKind> = {
  accept: 'allowedOnce',
  acceptForSession: 'allowedForSession',
  acceptAlways: 'allowedAlways',
}

function plainLine(line: string): string {
  return line
    .replace(/<!--.*?(?:-->|$)/g, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .trim()
}

export function thinkingStatus(reasoning: string, complete = false): string | null {
  for (const raw of reasoning.split(/\r?\n/).reverse()) {
    const line = raw.replace(/<!--.*?-->/g, '').trim()
    const heading = /^#{1,6}\s+(.+)$/.exec(line)?.[1] ?? /^(\*\*|__)((?:(?!\1).)+)\1$/.exec(line)?.[2]
    const text = heading ? plainLine(heading) : ''
    if (text) return text
  }
  const paragraphs = reasoning.split(/\r?\n[\t ]*\r?\n/)
  for (let index = paragraphs.length - 1; index >= 0; index--) {
    const paragraph = paragraphs[index].trimStart()
    const newline = paragraph.search(/\r?\n/)
    if (newline === -1 && index === paragraphs.length - 1 && !complete) continue
    const lead = plainLine(newline === -1 ? paragraph : paragraph.slice(0, newline))
    if (lead) return lead
  }
  return null
}


function dependencies(item: HistoryItem, context: ItemContext): unknown[] {
  switch (item.type) {
    case 'userMessage':
      return [context.fallbackOrigin, context.subagentWorking]
    case 'toolCall':
    case 'mcpToolCall':
    case 'dynamicToolCall':
      return [context.result, context.execution, context.turn ? !DONE.has(context.turn.status) : !isComplete(item)]
    case 'approvalResponse':
      return [context.approval]
    case 'userInputResponse':
      return [context.question]
    case 'error':
      return [context.turn?.providerError]
    default:
      return []
  }
}

function projectItem(item: HistoryItem, context: ItemContext): ItemProjection {
  const payload = item.payload
  const id = entryId(item)
  switch (item.type) {
    case 'userMessage': {
      const mode = str(payload.deliveryMode)
      const trigger = str(payload.triggerKind)
      if (trigger === 'kickoff') return {}
      if (mode === 'subagentMailbox' || trigger === 'subagentMailbox') {
        return mode === 'guidance' ? {} : { wake: { task: 'subagent', label: str(payload.triggerLabel).trim(), status: null, message: true } }
      }
      const isCustomTask = trigger.startsWith('task:') && trigger.length > 5 && !!str(payload.triggerStatus)
      if (trigger === 'terminal' || trigger === 'subagent' || isCustomTask || ((trigger === 'workflow' || trigger === 'thread') && !!str(payload.triggerStatus))) {
        if (mode === 'guidance') {
          const ending = trigger === 'subagent' ? subagentEndingEntry(item, context.subagentWorking) : null
          return ending ? { entry: ending } : {}
        }
        return {
          wake: {
            task: isCustomTask ? 'task' : trigger as TaskWake['task'],
            label: str(payload.triggerLabel).trim(),
            status: context.subagentWorking ? null : str(payload.triggerStatus) || null,
            ...(isCustomTask && str(payload.text).trim() ? { displayText: str(payload.text).trim() } : {}),
          },
          wakeEntry: (trigger === 'subagent' && str(payload.triggerStatus) && subagentEndingEntry(item, context.subagentWorking)) || undefined,
        }
      }
      const replyText = questionReplyText(str(payload.text))
      const text = replyText ?? str(payload.text)
      const images = userImages(payload.nativeInputParts)
      if (!text && images.length === 0) return {}
      const origin = originOf(payload) ?? (context.fallbackOrigin && !trigger ? { kind: 'thread' as const, label: '', threadId: context.fallbackOrigin } : null)
      return {
        entry: {
          kind: 'user',
          id,
          text: replyText ?? splitMessageComments(text).text,
          segments: replyText == null ? userSegments(text, payload.nativeInputParts) : [{ type: 'text', value: replyText }],
          images,
          added: mode === 'guidance',
          origin,
          goal: payload.sentAsGoal === true,
        },
      }
    }
    case 'agentMessage': {
      const text = str(payload.text)
      const phase = str(payload.phase)
      return text ? { entry: { kind: 'assistant', id, text, streaming: !isComplete(item), phase: phase === 'commentary' || phase === 'final' ? phase : null, at: item.createdAt, copy: false, changes: [] } } : {}
    }
    case 'reasoningContent':
      return { heading: thinkingStatus(str(payload.text), isComplete(item)) }
    case 'toolCall':
    case 'mcpToolCall':
    case 'dynamicToolCall': {
      const plan = planEntry(item, context.result)
      if (plan) return { entry: plan }
      if (isWrapUp(item)) return {}
      const action = threadActionOf(item, item.type === 'toolCall' ? context.result : item)
      if (action) return { action: { kind: 'threadAction', id, action } }
      const entry = toolEntry(item, context.result, context.execution, context.turn ? !DONE.has(context.turn.status) : !isComplete(item))
      return entry ? { entry } : {}
    }
    case 'imageGeneration': {
      const status = str(payload.status) || (isComplete(item) ? 'completed' : 'inProgress')
      const data = str(payload.result).trim()
      return { entry: { kind: 'image', id, status: status === 'failed' || status === 'completed' ? status : 'inProgress', uri: data ? imageUri(str(payload.mediaType).trim(), data) : null, dropped: payload.imageDropped === true, ...(str(payload.errorMessage) ? { error: str(payload.errorMessage) } : {}) } }
    }
    case 'approvalResponse': {
      const detail = approvalSubject(context.approval)
      return { entry: { kind: 'notice', id, notice: DECISION_NOTICE[str(payload.decision)] ?? 'rejected', ...(detail ? { detail } : {}) } }
    }
    case 'error': {
      const message = str(payload.message)
      return message ? { entry: failureEntry(id, message, context.turn?.providerError) } : {}
    }
    case 'systemNotice': {
      const entry = dividerOf(item)
      return entry ? { entry } : {}
    }
    case 'userInputResponse':
      return { entry: { kind: 'questions', id, questions: questionAnswersOf(context.question, item) } }
    default:
      return {}
  }
}

export function createItemProjector() {
  let cache = new WeakMap<HistoryItem, { dependencies: unknown[]; projection: ItemProjection }>()
  return {
    project(item: HistoryItem, context: ItemContext): ItemProjection {
      const inputs = dependencies(item, context)
      const previous = cache.get(item)
      if (previous && inputs.length === previous.dependencies.length && inputs.every((input, index) => Object.is(input, previous.dependencies[index]))) return previous.projection
      const projection = projectItem(item, context)
      cache.set(item, { dependencies: inputs, projection })
      return projection
    },
    clear() {
      cache = new WeakMap()
    },
  }
}

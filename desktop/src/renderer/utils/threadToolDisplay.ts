import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { readWrapUpCall, WRAP_UP_TOOL, type WrapUpQuestion } from '@dotcraft/sdk/wrap-up'
import type { ConversationItem } from '../types/conversation'

export const DESKTOP_THREAD_TOOL_NAMESPACE = 'desktop'
export const DESKTOP_CONVERSATION_TOOL_NAMESPACE = 'desktop_conversation'

export function isDesktopToolNamespace(namespace: string | undefined | null): boolean {
  return !namespace || namespace === DESKTOP_THREAD_TOOL_NAMESPACE || namespace === DESKTOP_CONVERSATION_TOOL_NAMESPACE
}
export const CREATE_THREAD_TOOL_NAME = 'CreateThread'
export const SEND_MESSAGE_TO_THREAD_TOOL_NAME = 'SendMessageToThread'

export type ThreadToolActionKind = 'created' | 'messaged'

export interface ThreadToolAction {
  kind: ThreadToolActionKind
  threadId: string
  /** Display name captured in the tool result at action time (may be stale). */
  displayName?: string
  workspacePath?: string
  projectId?: string
  /** Whether the target turn started immediately. */
  started: boolean
  /** Whether the message was queued behind a running turn (SendMessageToThread). */
  queued: boolean
}

export function threadActionProjectKey(action: ThreadToolAction): string {
  return normalizeWorkspaceProjectKey(action.projectId ?? action.workspacePath)
}

function matchesThreadTool(item: ConversationItem, toolName: string): boolean {
  if (item.toolName !== toolName) return false
  // Desktop thread tools are dynamic tools in the `desktop` namespace; tolerate a
  // missing namespace for forward/backward compatibility with other invocation shapes.
  return isDesktopToolNamespace(item.pluginNamespace)
}

/** True when the item is a Desktop CreateThread / SendMessageToThread invocation. */
export function isThreadActionToolItem(item: ConversationItem): boolean {
  return matchesThreadTool(item, CREATE_THREAD_TOOL_NAME)
    || matchesThreadTool(item, SEND_MESSAGE_TO_THREAD_TOOL_NAME)
}

export function turnThreadActions(
  items: readonly ConversationItem[],
  groupBy: 'action' | 'chat' = 'action'
): ThreadToolAction[] {
  const actions = new Map<string, ThreadToolAction>()
  for (const item of items) {
    if (!isThreadActionToolItem(item)) continue
    const action = parseThreadToolAction(item)
    if (!action) continue
    const key = JSON.stringify([groupBy === 'action' ? action.kind : null, threadActionProjectKey(action), action.threadId])
    if (!actions.has(key)) actions.set(key, action)
  }
  return [...actions.values()]
}

/**
 * Parse a successful thread-tool invocation into a card model. Returns null while
 * the call is still running, when it failed, or when the result lacks a thread id
 * (those keep their default inline rendering).
 */
export function parseThreadToolAction(item: ConversationItem): ThreadToolAction | null {
  if (item.success !== true) return null
  const result = item.structuredResult
  if (!result || typeof result !== 'object') return null
  const data = result as Record<string, unknown>

  if (matchesThreadTool(item, CREATE_THREAD_TOOL_NAME)) {
    const thread = data.thread as Record<string, unknown> | undefined
    const threadId = typeof thread?.id === 'string' ? thread.id : undefined
    if (!threadId) return null
    return {
      kind: 'created',
      threadId,
      displayName: typeof thread?.displayName === 'string' ? thread.displayName : undefined,
      workspacePath: typeof thread?.workspacePath === 'string' ? thread.workspacePath : undefined,
      projectId: typeof thread?.projectId === 'string' ? thread.projectId : undefined,
      started: data.started === true,
      queued: false
    }
  }

  if (matchesThreadTool(item, SEND_MESSAGE_TO_THREAD_TOOL_NAME)) {
    const threadId = typeof data.threadId === 'string' ? data.threadId : undefined
    if (!threadId) return null
    return {
      kind: 'messaged',
      threadId,
      displayName: undefined,
      workspacePath: typeof data.workspacePath === 'string' ? data.workspacePath : undefined,
      projectId: typeof data.projectId === 'string' ? data.projectId : undefined,
      started: data.started === true,
      queued: data.queued === true
    }
  }

  return null
}

export function threadTaskCardKind(item: ConversationItem): 'offer' | 'proposal' | null {
  if (!matchesThreadTool(item, CREATE_THREAD_TOOL_NAME)) return null
  const args = item.arguments
  if (!args || typeof args.proposalId === 'string') return null
  if (args.initiation === 'offer') return 'offer'
  if (args.initiation === 'ownInitiative') return 'proposal'
  return null
}

export interface TurnNextStep extends WrapUpQuestion {
  callId: string
  recap: string
}

export function isWrapUpItem(item: ConversationItem): boolean {
  return item.toolName === WRAP_UP_TOOL.name
    && (!item.pluginNamespace || item.pluginNamespace === DESKTOP_CONVERSATION_TOOL_NAMESPACE)
}

export function turnNextStep(items: readonly ConversationItem[]): TurnNextStep | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (!isWrapUpItem(item) || item.success !== true) continue
    const { recap, question } = readWrapUpCall(item.arguments, item.structuredResult)
    return question ? { callId: item.toolCallId ?? item.id, recap, ...question } : null
  }
  return null
}

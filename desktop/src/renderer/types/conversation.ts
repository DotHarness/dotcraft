import type { ComposerContextRecord, ThreadReferencesContext } from '../../shared/composerContext'
import { stripSystemReminderBlocks } from '../utils/systemReminderText'
import { readContextHandoff, type ContextHandoff } from './contextHandoff'

export type TurnStatus = 'running' | 'completed' | 'failed' | 'cancelled'

/** UI-only extended turn status that includes user wait states */
export type TurnStatusExtended = TurnStatus | 'waitingApproval' | 'waitingInput'

export type ItemType =
  | 'userMessage'
  | 'agentMessage'
  | 'reasoningContent'
  | 'commandExecution'
  | 'toolExecution'
  | 'imageGeneration'
  | 'webSearch'
  | 'toolCall'
  | 'dynamicToolCall'
  | 'mcpToolCall'
  | 'toolResult'
  | 'error'
  | 'approvalCard'
  | 'systemNotice'

/**
 * Payload for systemNotice items. Known kinds include `compacted`,
 * `forked`, `remoteRoute`, `channel`, and `contextHandoff`; the optional fields below mirror
 * `SystemNoticePayload` on the wire.
 */
export interface SystemNoticeInfo {
  kind: string
  contextHandoff?: ContextHandoff
  trigger?: string
  mode?: string
  tokensBefore?: number
  tokensAfter?: number
  percentLeftAfter?: number
  clearedToolResults?: number
  sourceThreadId?: string
  /** `remoteRoute`: why the thread's execution location moved, and where it moved. */
  reason?: string
  initiator?: string
  hostId?: string
  hostName?: string
  workspaceId?: string
  workspaceName?: string
  channelName?: string
  targetName?: string
}

export type ApprovalDecision =
  | 'accept'
  | 'acceptForSession'
  | 'acceptAlways'
  | 'decline'
  | 'cancel'

export type ApprovalType = 'shell' | 'file' | 'remoteResource' | 'computerUse'

export interface ApprovalShellInfo {
  reasons: string[]
  rememberedPrefixes: string[][]
  remembersExactCommand: boolean
}

export type ApprovalState =
  | 'pending'
  | 'accepted'
  | 'acceptedForSession'
  | 'acceptedAlways'
  | 'declined'
  | 'cancelled'

export type ItemStatus = 'started' | 'streaming' | 'completed'

export type ThreadImageRef = {
  turnId: string
  itemId: string
  index: number
  mediaType: string
}

export interface PluginFunctionContentItem {
  type: string
  text?: string
  dataBase64?: string
  mediaType?: string
  imageRef?: ThreadImageRef
}

export interface ToolSourceProvenance {
  kind: string
  sourceId?: string
  origin?: string
  sourceToolId?: string
  pluginId?: string
  functionId?: string
}

export interface ToolPresentationDescriptor {
  presentationId: string
  options?: Record<string, unknown>
}

export interface RemoteFileTransferProgress {
  kind: 'remoteFileTransfer'
  stage: 'preparing' | 'transferring'
  direction: 'upload' | 'download'
  localPath: string
  remotePath: string
  hostId: string
  hostDisplayName: string
  transferredBytes: number
  completedFiles: number
  completedBytes: number
  totalBytes?: number
  totalFiles?: number
  currentFile?: string
}

export interface WebSearchAction {
  type: 'search' | 'openPage' | 'findInPage' | 'other'
  query?: string
  queries?: string[]
  url?: string
  pattern?: string
}

export interface WebSearchInfo {
  status: 'inProgress' | 'completed' | 'failed'
  query: string
  action: WebSearchAction | null
  results: Record<string, unknown>[]
}

/**
 * Uses optional discriminated fields rather than a full union to keep rendering
 * code straightforward when mapping wire payloads.
 */
export interface ConversationItem {
  clientUserMessageId?: string
  id: string
  type: ItemType
  status: ItemStatus
  /** User or agent delivery mode, including non-blocking async agent messages. */
  deliveryMode?: 'normal' | 'queued' | 'guidance' | 'subagentMailbox' | 'async'
  /** Questions an async agent message asks while the turn keeps working. */
  questions?: AsyncQuestionSpec[]
  /** Primary text content: userMessage text, agentMessage markdown, error message */
  text?: string
  phase?: 'commentary' | 'final'
  /** Native user input parts used as the source of truth for history rendering. */
  nativeInputParts?: InputPart[]
  /** Materialized user input parts that were actually sent to the model. */
  materializedInputParts?: InputPart[]
  /** Optimistic-only: data URLs for user-attached images (not persisted by server) */
  imageDataUrls?: string[]
  /** Persisted local image metadata for user messages (rehydrated via thread/read). */
  images?: UserMessageImageRef[]
  reasoning?: string
  toolName?: string
  /** Safe server-projected source provenance used to authorize local renderers. */
  source?: ToolSourceProvenance
  /** Trusted server-projected local presentation descriptor. */
  presentation?: ToolPresentationDescriptor
  /** Correlation ID between toolCall and toolResult */
  toolCallId?: string
  command?: string
  workingDirectory?: string
  commandSource?: 'host'
  aggregatedOutput?: string
  exitCode?: number | null
  executionStatus?: 'inProgress' | 'completed' | 'failed' | 'cancelled'
  /** The command's process is still running, even after its tool call returned. */
  terminalRunning?: boolean
  terminalBackgrounded?: boolean
  terminalSessionId?: string
  /** Lines written to the command's process through WriteStdin. */
  terminalInputs?: string[]
  imageGenerationStatus?: 'inProgress' | 'completed' | 'failed'
  imageRef?: ThreadImageRef
  revisedPrompt?: string
  mediaType?: string
  /** Local path where the generated image was persisted */
  savedPath?: string
  saveStatus?: string
  saveErrorCode?: string
  savedHostId?: string
  savedWorkspaceId?: string
  webSearch?: WebSearchInfo

  /** Tool call arguments from item/started payload for toolCall items */
  arguments?: Record<string, unknown>
  outputDeferred?: boolean
  /** Raw incremental tool-call arguments JSON from item/toolCall/argumentsDelta */
  argumentsPreview?: string
  /** Extracted partial file content preview while WriteFile/EditFile is streaming */
  streamingFileContent?: string
  pluginId?: string
  pluginNamespace?: string
  functionName?: string
  contentItems?: PluginFunctionContentItem[]
  structuredResult?: unknown
  mcpServer?: string
  /** True only on the connection that received this terminal MCP item live. */
  mcpAppResourceUri?: string
  /** Read-only App Binding host metadata; never interpreted as MCP Apps authority. */
  meta?: Record<string, unknown>
  /** Read-only private iframe descriptor. Provenance is required before use. */
  toolUi?: ToolUiDescriptor
  errorCode?: string
  errorMessage?: string
  /** Tool result text updated on item/completed (toolResult) */
  result?: string
  /** Lightweight runtime preview from toolExecution items. */
  resultPreview?: string
  transferProgress?: RemoteFileTransferProgress
  success?: boolean
  /** Duration in milliseconds from tool start to completion */
  duration?: number
  createdAt: string
  completedAt?: string
  approvalRequestId?: string
  approvalType?: ApprovalType
  approvalOperation?: string
  approvalTarget?: string
  approvalReason?: string
  approvalShell?: ApprovalShellInfo
  approvalState?: ApprovalState
  /**
   * Set on a userMessage that was synthesized rather than typed by a human;
   * mirrors `UserMessagePayload.TriggerKind` on the server. A `thread` kind with a
   * `triggerStatus` is a server report about another chat; without one it is
   * synthesized client-side for the first message of a spawned thread.
   */
  triggerKind?:
    | 'kickoff'
    | 'automation'
    | 'goal'
    | 'app'
    | 'thread'
    | 'workflow'
    | 'sideChat'
    | 'subagentFollowupTask'
    | 'subagentMailbox'
    | 'subagentInput'
    | 'terminal'
    | 'subagent'
    | `task:${string}`
  /** Optional human-readable label for the automation source (e.g. automation name). */
  triggerLabel?: string
  /** Optional routing id for client-side click-through (e.g. automation id). */
  triggerRefId?: string
  triggerStatus?: string
  /**
   * True when this user message established the thread goal (the objective was sent "as a goal").
   * Durable provenance from `UserMessagePayload.SentAsGoal`; drives the "Sent as goal" badge.
   * Read this directly — never infer goal origin by matching message text to the current objective.
   */
  sentAsGoal?: boolean
  /** Populated only for systemNotice items (e.g. context-compacted markers). */
  systemNotice?: SystemNoticeInfo
}

export interface AsyncQuestionSpec {
  title: string
  options?: string[]
}

export interface ConversationTurn {
  id: string
  threadId: string
  status: TurnStatusExtended
  items: ConversationItem[]
  startedAt: string
  completedAt?: string
  tokenUsage?: { inputTokens: number; outputTokens: number }
  /** Error message set when status === 'failed' */
  error?: string
  /** Stable provider failure classification set when status === 'failed' */
  providerError?: string
  /** Reason set when status === 'cancelled' */
  cancelReason?: string
  /** Why the Turn started, and the thread it works for. */
  turnTrigger?: string
  parentThreadId?: string
  /** Reasoning effort captured when this turn started, independent of later composer changes. */
  reasoningEffort?: string | null
  /** Retained until every Item page has been loaded on demand. */
  summary?: { itemCount: number; nextCursor?: string }
  detailOrigin?: { itemCount: number; itemIds: ReadonlySet<string> }
}

/** Supported input part types for turn/start */
export type InputPart =
  | { type: 'contextRef'; context: ComposerContextRecord | ThreadReferencesContext }
  | { type: 'text'; text: string }
  | { type: 'skillRef'; name: string }
  | { type: 'mentionRef'; name: string; path: string }
  | { type: 'fileRef'; path: string; displayPath?: string }
  | { type: 'image'; url?: string; imageRef?: ThreadImageRef }
  | { type: 'localImage'; path: string; mimeType?: string; fileName?: string }

export interface ComposerFileAttachment {
  path: string
  fileName: string
  source?: 'client' | 'host'
}

export interface PendingComposerMessage {
  text: string
  inputParts?: InputPart[]
  files?: ComposerFileAttachment[]
}

export interface QueuedTurnInput {
  clientUserMessageId?: string
  id: string
  threadId: string
  nativeInputParts?: InputPart[]
  materializedInputParts?: InputPart[]
  displayText: string
  status: string
  createdAt: string
  readyAfterTurnId?: string | null
  triggerKind?: Exclude<ConversationItem['triggerKind'], 'thread'>
  triggerLabel?: string
  triggerRefId?: string
  triggerStatus?: string
  sentAsGoal?: boolean
}

export interface UserMessageImageRef {
  path: string
  mimeType?: string
  fileName?: string
}

export function isToolLikeItemType(
  type: string | undefined
): type is 'toolCall' | 'dynamicToolCall' | 'mcpToolCall' {
  return type === 'toolCall' || type === 'dynamicToolCall' || type === 'mcpToolCall'
}

const CONVERSATION_ITEM_TYPE_ALIASES: Record<string, ItemType> = {
  userMessage: 'userMessage',
  UserMessage: 'userMessage',
  agentMessage: 'agentMessage',
  AgentMessage: 'agentMessage',
  reasoningContent: 'reasoningContent',
  ReasoningContent: 'reasoningContent',
  commandExecution: 'commandExecution',
  CommandExecution: 'commandExecution',
  toolExecution: 'toolExecution',
  ToolExecution: 'toolExecution',
  imageGeneration: 'imageGeneration',
  ImageGeneration: 'imageGeneration',
  webSearch: 'webSearch',
  WebSearch: 'webSearch',
  toolCall: 'toolCall',
  ToolCall: 'toolCall',
  dynamicToolCall: 'dynamicToolCall',
  DynamicToolCall: 'dynamicToolCall',
  mcpToolCall: 'mcpToolCall',
  McpToolCall: 'mcpToolCall',
  toolResult: 'toolResult',
  ToolResult: 'toolResult',
  error: 'error',
  Error: 'error',
  approvalCard: 'approvalCard',
  ApprovalCard: 'approvalCard',
  systemNotice: 'systemNotice',
  SystemNotice: 'systemNotice'
}

export function normalizeConversationItemType(value: unknown): ItemType | undefined {
  if (typeof value !== 'string') return undefined
  return CONVERSATION_ITEM_TYPE_ALIASES[value.trim()]
}

function isStructuredInvocationType(type: ItemType): type is 'dynamicToolCall' | 'mcpToolCall' {
  return type === 'dynamicToolCall' || type === 'mcpToolCall'
}

export function normalizeThreadImageRef(value: unknown): ThreadImageRef | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const obj = value as Record<string, unknown>
  const turnId = typeof obj.turnId === 'string' && obj.turnId.length > 0 ? obj.turnId : undefined
  const itemId = typeof obj.itemId === 'string' && obj.itemId.length > 0 ? obj.itemId : undefined
  const index = typeof obj.index === 'number' && Number.isInteger(obj.index) && obj.index >= 0 ? obj.index : undefined
  const mediaType = typeof obj.mediaType === 'string' && obj.mediaType.length > 0 ? obj.mediaType : 'image/png'
  if (!turnId || !itemId || index === undefined) return undefined
  return { turnId, itemId, index, mediaType }
}

export function normalizePluginFunctionContentItems(
  value: unknown
): PluginFunctionContentItem[] | undefined {
  if (!Array.isArray(value)) return undefined

  const items = value
    .map((entry) => {
      if (entry == null || typeof entry !== 'object') return null
      const obj = entry as Record<string, unknown>
      const type = typeof obj.type === 'string' && obj.type.trim().length > 0
        ? obj.type.trim()
        : 'text'
      const text = typeof obj.text === 'string' ? obj.text : undefined
      const dataBase64 = typeof obj.dataBase64 === 'string' ? obj.dataBase64 : undefined
      const mediaType = typeof obj.mediaType === 'string' ? obj.mediaType : undefined
      const imageRef = normalizeThreadImageRef(obj.imageRef)
      return {
        type,
        ...(text !== undefined ? { text } : {}),
        ...(dataBase64 !== undefined ? { dataBase64 } : {}),
        ...(mediaType !== undefined ? { mediaType } : {}),
        ...(imageRef !== undefined ? { imageRef } : {})
      } satisfies PluginFunctionContentItem
    })
    .filter((item): item is PluginFunctionContentItem => item != null)

  return items.length > 0 ? items : undefined
}

export function normalizeToolSourceProvenance(value: unknown): ToolSourceProvenance | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const source = value as Record<string, unknown>
  if (typeof source.kind !== 'string' || source.kind.length === 0) return undefined
  const optionalString = (name: string): string | undefined => (
    typeof source[name] === 'string' && source[name] !== '' ? source[name] as string : undefined
  )
  return {
    kind: source.kind,
    sourceId: optionalString('sourceId'),
    origin: optionalString('origin'),
    sourceToolId: optionalString('sourceToolId'),
    pluginId: optionalString('pluginId'),
    functionId: optionalString('functionId')
  }
}

export function normalizeToolPresentation(value: unknown): ToolPresentationDescriptor | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const presentation = value as Record<string, unknown>
  if (typeof presentation.presentationId !== 'string' || presentation.presentationId.length === 0) return undefined
  const options = presentation.options
  return {
    presentationId: presentation.presentationId,
    ...(options != null && typeof options === 'object' && !Array.isArray(options)
      ? { options: options as Record<string, unknown> }
      : {})
  }
}

export function derivePluginFunctionResultText(
  contentItems: PluginFunctionContentItem[] | undefined,
  structuredResult: unknown,
  errorMessage?: string
): string | undefined {
  const textParts = contentItems
    ?.filter((item) => item.type === 'text' && typeof item.text === 'string' && item.text.length > 0)
    .map((item) => item.text as string) ?? []
  if (textParts.length > 0) return textParts.join('\n')

  if (structuredResult !== undefined && structuredResult !== null) {
    if (typeof structuredResult === 'string') return structuredResult
    try {
      return JSON.stringify(structuredResult, null, 2)
    } catch {
      return String(structuredResult)
    }
  }

  return errorMessage
}

/** User-attached image in the composer (temp file + preview) */
export interface ImageAttachment {
  source?: 'client' | 'host'
  tempPath: string
  dataUrl: string
  fileName: string
  mimeType: string
}

export type ThreadMode = 'agent' | 'plan'

function mapInputPart(raw: unknown): InputPart | null {
  if (raw == null || typeof raw !== 'object') return null
  const part = raw as Record<string, unknown>
  const type = typeof part.type === 'string' ? part.type : ''
  switch (type) {
    case 'contextRef':
      return { type: 'contextRef', context: part.context as ComposerContextRecord | ThreadReferencesContext }
    case 'text': {
      const text = typeof part.text === 'string' ? part.text : ''
      return { type: 'text', text }
    }
    case 'skillRef': {
      const name = typeof part.name === 'string' ? part.name.trim() : ''
      return name ? { type: 'skillRef', name } : null
    }
    case 'mentionRef': {
      const name = typeof part.name === 'string' ? part.name.trim() : ''
      const path = typeof part.path === 'string' ? part.path.trim() : ''
      return name && path ? { type: 'mentionRef', name, path } : null
    }
    case 'fileRef': {
      const path = typeof part.path === 'string' ? part.path.trim() : ''
      if (!path) return null
      const displayPath = typeof part.displayPath === 'string' && part.displayPath.trim() !== ''
        ? part.displayPath
        : undefined
      return { type: 'fileRef', path, ...(displayPath ? { displayPath } : {}) }
    }
    case 'image': {
      const url = typeof part.url === 'string' ? part.url.trim() : ''
      const imageRef = normalizeThreadImageRef(part.imageRef)
      if (url) return { type: 'image', url, ...(imageRef ? { imageRef } : {}) }
      return imageRef ? { type: 'image', imageRef } : null
    }
    case 'localImage': {
      const path = typeof part.path === 'string' ? part.path.trim() : ''
      if (!path) return null
      const mimeType = typeof part.mimeType === 'string' && part.mimeType.trim() !== ''
        ? part.mimeType
        : undefined
      const fileName = typeof part.fileName === 'string' && part.fileName.trim() !== ''
        ? part.fileName
        : undefined
      return { type: 'localImage', path, ...(mimeType ? { mimeType } : {}), ...(fileName ? { fileName } : {}) }
    }
    default:
      return null
  }
}

/** Read-only private iframe descriptor surfaced on persisted tool items. */
export interface ToolUiDescriptor {
  resourceUri: string
  visibility?: string[]
  csp?: {
    connectDomains?: string[]
    resourceDomains?: string[]
    frameDomains?: string[]
  }
  permissions?: string[]
  prefersBorder?: boolean
  domain?: string
}

function toStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined
}

/** Parses a read-only private descriptor; the renderer separately requires matching provenance. */
export function normalizeToolUiDescriptor(value: unknown): ToolUiDescriptor | undefined {
  if (value == null || typeof value !== 'object') return undefined
  const obj = value as Record<string, unknown>
  const resourceUri = typeof obj.resourceUri === 'string' ? obj.resourceUri.trim() : ''
  if (!resourceUri.startsWith('ui://')) return undefined

  const descriptor: ToolUiDescriptor = { resourceUri }
  const visibility = toStringArray(obj.visibility)
  if (visibility) descriptor.visibility = visibility
  const permissions = toStringArray(obj.permissions)
  if (permissions) descriptor.permissions = permissions
  if (typeof obj.prefersBorder === 'boolean') descriptor.prefersBorder = obj.prefersBorder
  if (typeof obj.domain === 'string') descriptor.domain = obj.domain
  if (obj.csp != null && typeof obj.csp === 'object') {
    const csp = obj.csp as Record<string, unknown>
    descriptor.csp = {
      connectDomains: toStringArray(csp.connectDomains),
      resourceDomains: toStringArray(csp.resourceDomains),
      frameDomains: toStringArray(csp.frameDomains)
    }
  }
  return descriptor
}

export function normalizeApprovalShell(value: unknown): ApprovalShellInfo | undefined {
  if (value == null || typeof value !== 'object') return undefined
  return value as ApprovalShellInfo
}

/**
 * The AppServer nests item content under `payload`, but streaming events send it
 * flat, so every field falls back across both shapes.
 */
export function wireItemToConversationItem(raw: Record<string, unknown>): ConversationItem {
  const type = normalizeConversationItemType(raw.type) ?? ((raw.type as ItemType | undefined) ?? 'agentMessage')
  const payload = (raw.payload ?? {}) as Record<string, unknown>
  const isStructuredInvocation = isStructuredInvocationType(type)
  const invocationContentItems = isStructuredInvocation
    ? normalizePluginFunctionContentItems(
      raw.contentItems ?? payload.contentItems ?? payload.modelContentItems ?? payload.content
    )
    : undefined
  const toolResultContentItems = type === 'toolResult'
    ? normalizePluginFunctionContentItems(raw.contentItems ?? payload.contentItems)
    : undefined
  const invocationStructuredResult = isStructuredInvocation || type === 'toolResult'
    ? ((raw.structuredResult as unknown)
      ?? (payload.structuredResult as unknown)
      ?? (payload.structuredContent as unknown))
    : undefined
  const invocationMeta = isStructuredInvocation
    ? ((raw._meta as Record<string, unknown> | undefined)
      ?? (payload._meta as Record<string, unknown> | undefined))
    : undefined
  const invocationToolUi = isStructuredInvocation
    ? normalizeToolUiDescriptor((raw.ui as unknown) ?? (payload.ui as unknown))
    : undefined
  const rawErrorMessage = (raw.errorMessage as string | undefined)
    ?? (payload.errorMessage as string | undefined)
  const invocationErrorMessage = isStructuredInvocation
    ? rawErrorMessage
    : undefined
  const invocationResult = isStructuredInvocation
    ? derivePluginFunctionResultText(
      invocationContentItems,
      invocationStructuredResult,
      invocationErrorMessage
    )
    : undefined
  const payloadImagesRaw = (raw.images ?? payload.images) as unknown
  const payloadNativeInputPartsRaw = (raw.nativeInputParts ?? payload.nativeInputParts) as unknown
  const payloadMaterializedInputPartsRaw =
    (raw.materializedInputParts ?? payload.materializedInputParts) as unknown
  const payloadImages = Array.isArray(payloadImagesRaw)
    ? payloadImagesRaw
      .map((entry) => {
        if (entry == null || typeof entry !== 'object') return null
        const obj = entry as Record<string, unknown>
        const path = typeof obj.path === 'string' ? obj.path.trim() : ''
        if (!path) return null
        const mimeType = typeof obj.mimeType === 'string' ? obj.mimeType.trim() : ''
        const fileName = typeof obj.fileName === 'string' ? obj.fileName.trim() : ''
        return {
          path,
          ...(mimeType ? { mimeType } : {}),
          ...(fileName ? { fileName } : {})
        } satisfies UserMessageImageRef
      })
      .filter((img): img is UserMessageImageRef => img != null)
    : undefined
  const payloadNativeInputParts = Array.isArray(payloadNativeInputPartsRaw)
    ? payloadNativeInputPartsRaw.map(mapInputPart).filter((part): part is InputPart => part != null)
    : undefined
  const payloadMaterializedInputParts = Array.isArray(payloadMaterializedInputPartsRaw)
    ? payloadMaterializedInputPartsRaw.map(mapInputPart).filter((part): part is InputPart => part != null)
    : undefined
  const createdAt = (raw.createdAt as string | undefined) ?? new Date().toISOString()
  const completedAt = raw.completedAt as string | undefined
  const text = (raw.text as string | undefined)
    ?? (payload.text as string | undefined)
    ?? (raw.content as string | undefined)
    ?? (payload.message as string | undefined)
  const source = normalizeToolSourceProvenance(raw.source ?? payload.source)
  const presentation = normalizeToolPresentation(raw.presentation ?? payload.presentation)

  return {
    id: (raw.id as string) ?? '',
    type,
    status: raw.status === 'started' || raw.status === 'streaming' ? raw.status : 'completed',
    deliveryMode: normalizeDeliveryMode(
      (raw.deliveryMode as unknown) ?? (payload.deliveryMode as unknown)
    ),
    questions: type === 'agentMessage' ? normalizeAsyncQuestions(raw.questions ?? payload.questions) : undefined,
    text: type === 'userMessage' && typeof text === 'string'
      ? stripSystemReminderBlocks(text)
      : text,
    phase: (raw.phase ?? payload.phase) === 'commentary' ? 'commentary' : (raw.phase ?? payload.phase) === 'final' ? 'final' : undefined,
    clientUserMessageId: (raw.clientUserMessageId ?? payload.clientUserMessageId) as string | undefined,
    nativeInputParts: payloadNativeInputParts,
    materializedInputParts: payloadMaterializedInputParts,
    reasoning: (raw.reasoning as string | undefined)
      ?? (type === 'reasoningContent' ? (payload.text as string | undefined) : undefined)
      ?? (raw.content as string | undefined),
    toolName: (raw.toolName as string | undefined)
      ?? (payload.toolName as string | undefined)
      ?? (raw.functionName as string | undefined)
      ?? (payload.functionName as string | undefined)
      ?? (raw.name as string | undefined),
    source,
    presentation,
    toolCallId: (raw.toolCallId as string | undefined)
      ?? (payload.callId as string | undefined)
      ?? (raw.callId as string | undefined),
    command: (raw.command as string | undefined)
      ?? (payload.command as string | undefined),
    workingDirectory: (raw.workingDirectory as string | undefined)
      ?? (payload.workingDirectory as string | undefined),
    commandSource: (raw.commandSource as 'host' | undefined)
      ?? (payload.source as 'host' | undefined),
    aggregatedOutput: (raw.aggregatedOutput as string | undefined)
      ?? (payload.aggregatedOutput as string | undefined),
    exitCode: (raw.exitCode as number | null | undefined)
      ?? (payload.exitCode as number | null | undefined),
    executionStatus: (raw.executionStatus as ConversationItem['executionStatus'] | undefined)
      ?? (payload.status as ConversationItem['executionStatus'] | undefined),
    terminalSessionId: type === 'commandExecution' ? (payload.sessionId as string | undefined) : undefined,
    imageGenerationStatus: type === 'imageGeneration'
      ? normalizeLifecycleStatus((raw.imageGenerationStatus as unknown) ?? (payload.status as unknown))
      : undefined,
    imageRef: type === 'imageGeneration'
      ? normalizeThreadImageRef(raw.imageRef ?? payload.imageRef)
      : undefined,
    revisedPrompt: type === 'imageGeneration'
      ? ((raw.revisedPrompt as string | undefined) ?? (payload.revisedPrompt as string | undefined))
      : undefined,
    mediaType: type === 'imageGeneration'
      ? ((raw.mediaType as string | undefined) ?? (payload.mediaType as string | undefined) ?? 'image/png')
      : undefined,
    savedPath: type === 'imageGeneration'
      ? ((raw.savedPath as string | undefined) ?? (payload.savedPath as string | undefined))
      : undefined,
    saveStatus: type === 'imageGeneration'
      ? ((raw.saveStatus as string | undefined) ?? (payload.saveStatus as string | undefined))
      : undefined,
    saveErrorCode: type === 'imageGeneration'
      ? ((raw.saveErrorCode as string | undefined) ?? (payload.saveErrorCode as string | undefined))
      : undefined,
    savedHostId: type === 'imageGeneration'
      ? ((raw.savedHostId as string | undefined) ?? (payload.savedHostId as string | undefined))
      : undefined,
    savedWorkspaceId: type === 'imageGeneration'
      ? ((raw.savedWorkspaceId as string | undefined) ?? (payload.savedWorkspaceId as string | undefined))
      : undefined,
    webSearch: type === 'webSearch' ? mapWebSearch(raw, payload) : undefined,
    resultPreview: (raw.resultPreview as string | undefined)
      ?? (payload.resultPreview as string | undefined),
    arguments: (raw.arguments as Record<string, unknown> | undefined)
      ?? (payload.arguments as Record<string, unknown> | undefined),
    outputDeferred: raw.outputDeferred === true ? true : undefined,
    pluginId: (raw.pluginId as string | undefined)
      ?? (payload.pluginId as string | undefined),
    pluginNamespace: (raw.namespace as string | undefined)
      ?? (payload.namespace as string | undefined),
    functionName: (raw.functionName as string | undefined)
      ?? (payload.functionName as string | undefined),
    contentItems: invocationContentItems ?? toolResultContentItems,
    structuredResult: invocationStructuredResult,
    mcpServer: type === 'mcpToolCall'
      ? ((raw.server as string | undefined) ?? (payload.server as string | undefined))
      : undefined,
    mcpAppResourceUri: type === 'mcpToolCall'
      ? (payload.mcpAppResourceUri as string | undefined)
      : undefined,
    meta: invocationMeta,
    toolUi: invocationToolUi,
    errorCode: (raw.errorCode as string | undefined)
      ?? (payload.errorCode as string | undefined),
    errorMessage: invocationErrorMessage ?? rawErrorMessage,
    result: (raw.result as string | undefined)
      ?? (payload.result as string | undefined)
      ?? invocationResult,
    duration: (raw.duration as number | undefined)
      ?? (payload.durationMs as number | undefined),
    success: (raw.success as boolean | undefined)
      ?? (payload.success as boolean | undefined),
    images: payloadImages,
    triggerKind: normalizeTriggerKind(
      (raw.triggerKind as unknown) ?? (payload.triggerKind as unknown)
    ),
    triggerLabel: (raw.triggerLabel as string | undefined)
      ?? (payload.triggerLabel as string | undefined),
    triggerRefId: (raw.triggerRefId as string | undefined)
      ?? (payload.triggerRefId as string | undefined),
    triggerStatus: (raw.triggerStatus as string | undefined)
      ?? (payload.triggerStatus as string | undefined),
    sentAsGoal: (raw.sentAsGoal as boolean | undefined) ?? (payload.sentAsGoal as boolean | undefined),
    systemNotice: type === 'systemNotice' ? mapSystemNotice(raw, payload) : undefined,
    createdAt,
    completedAt
  }
}

function mapSystemNotice(
  raw: Record<string, unknown>,
  payload: Record<string, unknown>
): SystemNoticeInfo {
  const kind =
    (typeof payload.kind === 'string' && payload.kind)
    || (typeof raw.kind === 'string' && raw.kind)
    || ''
  return {
    kind,
    contextHandoff: kind === 'contextHandoff' ? readContextHandoff(payload.from ?? raw.from, payload.to ?? raw.to) : undefined,
    trigger: typeof payload.trigger === 'string' ? payload.trigger : undefined,
    mode: typeof payload.mode === 'string' ? payload.mode : undefined,
    tokensBefore: typeof payload.tokensBefore === 'number' ? payload.tokensBefore : undefined,
    tokensAfter: typeof payload.tokensAfter === 'number' ? payload.tokensAfter : undefined,
    percentLeftAfter:
      typeof payload.percentLeftAfter === 'number' ? payload.percentLeftAfter : undefined,
    clearedToolResults:
      typeof payload.clearedToolResults === 'number' ? payload.clearedToolResults : undefined,
    sourceThreadId:
      typeof payload.sourceThreadId === 'string' ? payload.sourceThreadId : undefined,
    reason: noticeText(raw, payload, 'reason'),
    initiator: noticeText(raw, payload, 'initiator'),
    hostId: noticeText(raw, payload, 'hostId'),
    hostName: noticeText(raw, payload, 'hostName'),
    workspaceId: noticeText(raw, payload, 'workspaceId'),
    workspaceName: noticeText(raw, payload, 'workspaceName'),
    channelName: noticeText(raw, payload, 'channelName'),
    targetName: noticeText(raw, payload, 'targetName')
  }
}

function noticeText(
  raw: Record<string, unknown>,
  payload: Record<string, unknown>,
  key: string
): string | undefined {
  const value = typeof payload[key] === 'string' ? payload[key] : raw[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function normalizeTriggerKind(
  value: unknown
): ConversationItem['triggerKind'] | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === 'sidechat') return 'sideChat'
  if (normalized === 'subagentfollowuptask') return 'subagentFollowupTask'
  if (normalized === 'subagentmailbox') return 'subagentMailbox'
  if (normalized === 'subagentinput') return 'subagentInput'
  if (
    normalized === 'kickoff' ||
    normalized === 'automation' ||
    normalized === 'goal' ||
    normalized === 'app' ||
    normalized === 'workflow' ||
    normalized === 'terminal' ||
    normalized === 'subagent' ||
    normalized === 'thread'
  ) {
    return normalized
  }
  if (/^task:[a-z0-9][a-z0-9_-]*$/.test(normalized)) {
    const customKind = normalized.slice(5)
    if (customKind !== 'shell' && customKind !== 'agent' && customKind !== 'workflow' && customKind !== 'thread') {
      return normalized as `task:${string}`
    }
  }
  return undefined
}

function normalizeAsyncQuestions(value: unknown): AsyncQuestionSpec[] | undefined {
  if (!Array.isArray(value)) return undefined
  const questions = value.flatMap((entry): AsyncQuestionSpec[] => {
    if (!entry || typeof entry !== 'object') return []
    const { title, options } = entry as Record<string, unknown>
    if (typeof title !== 'string') return []
    return [{
      title,
      ...(Array.isArray(options) ? { options: options.filter((option): option is string => typeof option === 'string') } : {})
    }]
  })
  return questions.length > 0 ? questions : undefined
}

function normalizeDeliveryMode(value: unknown): 'normal' | 'queued' | 'guidance' | 'subagentMailbox' | 'async' | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim()
  if (
    normalized === 'normal'
    || normalized === 'queued'
    || normalized === 'guidance'
    || normalized === 'subagentMailbox'
    || normalized === 'async'
  ) {
    return normalized
  }
  return undefined
}

function mapWebSearch(raw: Record<string, unknown>, payload: Record<string, unknown>): WebSearchInfo {
  const status = normalizeLifecycleStatus(payload.status) ?? 'inProgress'
  const query = payload.query ?? raw.query
  const results = payload.results ?? raw.results
  return {
    status,
    query: typeof query === 'string' ? query : '',
    action: normalizeWebSearchAction(payload.action ?? raw.action),
    results: Array.isArray(results)
      ? results.filter((entry): entry is Record<string, unknown> =>
        entry != null && typeof entry === 'object' && !Array.isArray(entry))
      : []
  }
}

function normalizeWebSearchAction(value: unknown): WebSearchAction | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const text = (field: unknown): string | undefined => typeof field === 'string' ? field : undefined
  switch (raw.type) {
    case 'search': {
      const queries = Array.isArray(raw.queries)
        ? raw.queries.filter((entry): entry is string => typeof entry === 'string')
        : undefined
      return { type: 'search', query: text(raw.query), queries }
    }
    case 'openPage':
      return { type: 'openPage', url: text(raw.url) }
    case 'findInPage':
      return { type: 'findInPage', url: text(raw.url), pattern: text(raw.pattern) }
    default:
      return { type: 'other' }
  }
}

function normalizeLifecycleStatus(
  value: unknown
): ConversationItem['imageGenerationStatus'] | undefined {
  if (value === 'inProgress' || value === 'completed' || value === 'failed') return value
  return undefined
}

export function wireTurnToConversationTurn(raw: Record<string, unknown>): ConversationTurn {
  const rawItems = Array.isArray(raw.items) ? (raw.items as Record<string, unknown>[]) : []
  return {
    id: (raw.id as string) ?? '',
    threadId: (raw.threadId as string) ?? '',
    status: (raw.status as TurnStatusExtended) ?? 'completed',
    items: rawItems.map(wireItemToConversationItem),
    startedAt: (raw.startedAt as string) ?? new Date().toISOString(),
    completedAt: (raw.completedAt as string | undefined),
    tokenUsage: raw.tokenUsage as ConversationTurn['tokenUsage'],
    error: (raw.error as string | undefined),
    providerError: (raw.providerError as string | undefined),
    cancelReason: (raw.reason as string | undefined),
    ...(typeof raw.turnTrigger === 'string' ? { turnTrigger: raw.turnTrigger } : {}),
    ...(typeof raw.parentThreadId === 'string' ? { parentThreadId: raw.parentThreadId } : {}),
    ...(typeof raw.reasoningEffort === 'string' || raw.reasoningEffort === null ? { reasoningEffort: raw.reasoningEffort } : {}),
    ...(raw.itemsView === 'summary' || raw.itemsView === 'none'
      ? { summary: { itemCount: Number(raw.itemCount ?? rawItems.length) } } : {})
  }
}

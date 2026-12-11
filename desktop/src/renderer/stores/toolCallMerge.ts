import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { isShellCommandKind, resolveToolKind } from '../utils/toolKind'

export function isTerminalExecutionStatus(status: ConversationItem['executionStatus'] | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}

export function mergeCommandExecutionIntoToolCall(
  item: ConversationItem,
  commandExecution: Partial<ConversationItem>
): ConversationItem {
  if (item.type !== 'toolCall') return item
  if (!isShellCommandKind(resolveToolKind(item))) return item
  if (!commandExecution.toolCallId || item.toolCallId !== commandExecution.toolCallId) return item
  const commandOutput = commandExecution.aggregatedOutput
  const currentOutput = item.aggregatedOutput
  const terminalHandedOff = commandExecution.executionStatus === 'inProgress' && Boolean(commandExecution.terminalSessionId)
  const staleInProgressCommand =
    commandExecution.executionStatus === 'inProgress'
    && isTerminalExecutionStatus(item.executionStatus)
  const terminalPreviewOutput =
    staleInProgressCommand && !commandOutput
      ? (item.aggregatedOutput && item.aggregatedOutput.length > 0
          ? item.aggregatedOutput
          : item.resultPreview ?? item.result)
      : undefined
  const aggregatedOutput =
    terminalPreviewOutput
      ?? (commandOutput != null
      && commandExecution.executionStatus === 'inProgress'
      && currentOutput != null
      && currentOutput.length > commandOutput.length
      && currentOutput.startsWith(commandOutput)
      ? currentOutput
      : commandOutput ?? currentOutput)

  return {
    ...item,
    command: commandExecution.command ?? item.command,
    workingDirectory: commandExecution.workingDirectory ?? item.workingDirectory,
    aggregatedOutput,
    executionStatus: staleInProgressCommand
      ? item.executionStatus
      : commandExecution.executionStatus ?? item.executionStatus,
    terminalRunning: commandExecution.status === 'completed' ? false : item.terminalRunning ?? (terminalHandedOff || undefined),
    terminalBackgrounded: terminalHandedOff || item.terminalBackgrounded,
    terminalSessionId: commandExecution.terminalSessionId ?? item.terminalSessionId,
    exitCode: commandExecution.exitCode ?? item.exitCode,
    commandSource: commandExecution.commandSource ?? item.commandSource,
    duration: commandExecution.duration ?? item.duration
  }
}

export function mergeToolExecutionIntoToolCall(
  item: ConversationItem,
  toolExecution: Partial<ConversationItem>
): ConversationItem {
  if (item.type !== 'toolCall') return item
  if (!toolExecution.toolCallId || item.toolCallId !== toolExecution.toolCallId) return item
  const resultPreview = toolExecution.executionStatus === 'failed'
    ? toolExecution.errorMessage ?? toolExecution.resultPreview ?? item.resultPreview
    : toolExecution.resultPreview ?? toolExecution.errorMessage ?? item.resultPreview

  return {
    ...item,
    status: 'completed',
    success: toolExecution.success ?? item.success,
    duration: toolExecution.duration ?? item.duration,
    resultPreview,
    result: item.result ?? resultPreview,
    transferProgress: undefined,
    errorMessage: toolExecution.errorMessage ?? item.errorMessage,
    executionStatus: toolExecution.executionStatus ?? item.executionStatus,
    completedAt: toolExecution.completedAt ?? item.completedAt
  }
}

export function mergeToolResultIntoToolCall(
  item: ConversationItem,
  toolResult: Partial<ConversationItem>
): ConversationItem {
  if (item.type !== 'toolCall') return item
  if (!toolResult.toolCallId || item.toolCallId !== toolResult.toolCallId) return item

  const startMs = item.createdAt ? Date.parse(item.createdAt) : Date.now()
  const completedAt = toolResult.completedAt ?? item.completedAt ?? new Date().toISOString()
  const endMs = Date.parse(completedAt)
  const duration =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(0, endMs - startMs)
      : item.duration

  return {
    ...item,
    status: 'completed',
    result: toolResult.result ?? item.result ?? '',
    transferProgress: undefined,
    contentItems: toolResult.contentItems ?? item.contentItems,
    structuredResult: toolResult.structuredResult ?? item.structuredResult,
    success: toolResult.success ?? item.success ?? true,
    errorCode: toolResult.errorCode ?? item.errorCode,
    duration,
    completedAt
  }
}

export function mergeToolCallResults(turn: ConversationTurn): ConversationTurn {
  const items = mergeToolCallItems(turn.items, false)
  return items === turn.items ? turn : { ...turn, items: items.filter((item) => item.type !== 'toolExecution') }
}

/** Keeps execution items, which can arrive before their call while a Turn streams. */
export function mergeLiveToolCallResults(turn: ConversationTurn): ConversationTurn {
  const items = mergeToolCallItems(turn.items, true)
  return items === turn.items ? turn : { ...turn, items }
}

function mergeToolCallItems(items: ConversationItem[], live: boolean): ConversationItem[] {
  const resultByCallId = new Map<string, ConversationItem>()
  const commandExecutionByCallId = new Map<string, ConversationItem>()
  const toolExecutionByCallId = new Map<string, ConversationItem>()
  for (const item of items) {
    if (item.type === 'toolResult' && item.toolCallId) {
      resultByCallId.set(item.toolCallId, item)
    }
    if (item.type === 'commandExecution' && item.toolCallId) {
      commandExecutionByCallId.set(item.toolCallId, item)
    }
    if (item.type === 'toolExecution' && item.toolCallId && (!live || item.status === 'completed')) {
      toolExecutionByCallId.set(item.toolCallId, item)
    }
  }
  if (resultByCallId.size === 0 && commandExecutionByCallId.size === 0 && toolExecutionByCallId.size === 0) return items

  return items.map((item) => {
    if (item.type !== 'toolCall') return item
    const resultItem = resultByCallId.get(item.toolCallId ?? '')
    const commandExecution = commandExecutionByCallId.get(item.toolCallId ?? '')
    const toolExecution = toolExecutionByCallId.get(item.toolCallId ?? '')
    if (!resultItem) {
      const mergedWithToolExecution = toolExecution
        ? mergeToolExecutionIntoToolCall(item, toolExecution)
        : item
      return commandExecution
        ? mergeCommandExecutionIntoToolCall(mergedWithToolExecution, commandExecution)
        : mergedWithToolExecution
    }

    const resultText = resultItem.result ?? ''
    const success = resultItem.success !== false
    const startMs = item.createdAt ? new Date(item.createdAt).getTime() : 0
    const endMs = resultItem.completedAt ? new Date(resultItem.completedAt).getTime() : startMs

    const merged: ConversationItem = {
      ...item,
      result: resultText,
      structuredResult: resultItem.structuredResult ?? item.structuredResult,
      success,
      duration: endMs - startMs,
      completedAt: resultItem.completedAt
    }
    const mergedWithToolExecution = toolExecution
      ? mergeToolExecutionIntoToolCall(merged, toolExecution)
      : merged
    return commandExecution
      ? mergeCommandExecutionIntoToolCall(mergedWithToolExecution, commandExecution)
      : mergedWithToolExecution
  })
}

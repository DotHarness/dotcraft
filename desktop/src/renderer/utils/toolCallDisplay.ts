import {
  AppWindow,
  BookOpen,
  Brain,
  CircleStop,
  Folder,
  Globe,
  MessageCircleQuestionMark,
  MessageSquare,
  MessageSquareText,
  MessagesSquare,
  Monitor,
  Pencil,
  Search,
  Send,
  ShieldAlert,
  Split,
  Wrench,
  type LucideIcon
} from 'lucide-react'
import { BrowserCursorGlyph } from '../components/ui/BrowserCursorGlyph'
import { TerminalGlyph } from '../components/ui/TerminalGlyph'
import { translate, type AppLocale } from '../../shared/locales'
import type { ConversationItem } from '../types/conversation'
import { formatBoardToolLabel, isBoardOperation } from './boardToolDisplay'
import { formatDesktopToolLabel, getDesktopToolIcon, resolveDesktopToolOperation } from './desktopToolDisplay'
import { formatMemoryRecallLabel } from './memoryToolDisplay'
import { formatSkillViewLabel } from './skillViewToolDisplay'
import { formatSkillOperationLabel } from './skillOperationDisplay'
import {
  isShellCommandKind,
  resolveMemoryOperation,
  resolveSkillOperation,
  resolveToolKind,
  resolveToolOperation,
  type ToolKind,
  type ToolKindSource
} from './toolKind'
import { formatInvocationDisplay, invocationNeedsCallingPrefix } from './webToolDisplay'
import { formatNodeReplLabel, getNodeReplSurface } from './nodeReplToolDisplay'
import type { ToolActivityMotion } from '../components/conversation/ToolActivityGlyph'

type ToolArgs = Record<string, unknown> | undefined

const EXPLORE_ICONS: Partial<Record<ToolKind, ToolRowIcon>> = {
  read: { icon: BookOpen, motion: 'read' },
  explore: { icon: BookOpen, motion: 'read' },
  grep: { icon: Search, motion: 'search' },
  find: { icon: Folder }
}

/**
 * Best-effort extraction of a string field from a partial JSON fragment.
 * Tolerates incomplete strings by returning whatever has arrived when the
 * closing quote is missing, which keeps streaming previews useful.
 */
export function extractPartialJsonStringValue(json: string, key: string): string | null {
  const keyPattern = `"${key}"`
  const keyIndex = json.indexOf(keyPattern)
  if (keyIndex < 0) return null
  const colonIndex = json.indexOf(':', keyIndex + keyPattern.length)
  if (colonIndex < 0) return null
  const quoteIndex = json.indexOf('"', colonIndex + 1)
  if (quoteIndex < 0) return null

  let escaped = false
  let out = ''
  for (let i = quoteIndex + 1; i < json.length; i += 1) {
    const ch = json[i]
    if (escaped) {
      switch (ch) {
        case 'n': out += '\n'; break
        case 'r': out += '\r'; break
        case 't': out += '\t'; break
        case 'b': out += '\b'; break
        case 'f': out += '\f'; break
        case '\\': out += '\\'; break
        case '"': out += '"'; break
        case '/': out += '/'; break
        case 'u': {
          const codeUnit = json.slice(i + 1, i + 5)
          if (/^[0-9a-fA-F]{4}$/.test(codeUnit)) {
            out += String.fromCharCode(Number.parseInt(codeUnit, 16))
            i += 4
          } else {
            // Preserve incomplete or invalid escapes until the stream supplies
            // enough input to decode them safely on a later render.
            out += '\\u'
          }
          break
        }
        default: out += '\\' + ch; break
      }
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') {
      return out
    }
    out += ch
  }

  return out
}

/** While board arguments stream, only the fields that name the call are read. */
export function extractBoardArguments(preview: string): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  for (const key of ['channelName', 'newChannelName', 'threadId', 'query', 'text']) {
    const value = extractPartialJsonStringValue(preview, key)
    if (value) args[key] = value
  }
  return args
}

export function getFilename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

export function extractPlanTitle(markdown: string | null | undefined): string {
  if (!markdown) return ''
  const h1 = markdown
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .find((line) => /^#\s+/.test(line.trimStart()))
  return h1 ? stripMarkdownHeading(h1) : ''
}

function stripMarkdownHeading(line: string): string {
  return line.trim().replace(/^#+\s*/, '').replace(/\s*#+\s*$/, '').trim()
}

function toPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value)
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed
    }
  }
  return undefined
}

function formatReadFileLabel(args: ToolArgs, locale: AppLocale): string | null {
  const path = typeof args?.path === 'string' ? args.path : ''
  if (!path) return null

  const filename = getFilename(path)
  const start = toPositiveInt(args?.offset)
  const limit = toPositiveInt(args?.limit)

  if (start && limit) {
    const end = start + limit - 1
    return translate(locale, 'toolCall.readFile.range', { filename, start, end })
  }

  if (start) {
    return translate(locale, 'toolCall.readFile.from', { filename, start })
  }

  return translate(locale, 'toolCall.readFile.single', { filename })
}

function normalizeStatus(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

const MAX_SHELL_COMMAND_SUMMARY_CHARS = 500

function normalizeSummary(content: string): string {
  return content.replace(/\s+/g, ' ').trim()
}

export function formatShellCommandSummary(command: string | null | undefined): string {
  if (!command) return ''
  const collapsed = normalizeSummary(command)
  return collapsed.length <= MAX_SHELL_COMMAND_SUMMARY_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_SHELL_COMMAND_SUMMARY_CHARS - 1)}…`
}

function asObjectArray(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is Record<string, unknown> => (
    typeof entry === 'object' && entry != null
  ))
}

export function getRequestUserInputQuestionCount(args: ToolArgs): number | undefined {
  const questions = args?.questions
  return Array.isArray(questions) && questions.length > 0 ? questions.length : undefined
}

function formatRequestUserInputLabel(args: ToolArgs, locale: AppLocale): string {
  const count = getRequestUserInputQuestionCount(args)
  const prefix = 'toolCall.requestUserInput'
  if (count === 1) return translate(locale, `${prefix}.single`)
  if (count && count > 1) return translate(locale, `${prefix}.multiple`, { count })
  return translate(locale, `${prefix}.generic`)
}

function todoSummary(todo: Record<string, unknown> | undefined): string | null {
  const content = typeof todo?.content === 'string' ? todo.content : ''
  return content.trim() ? normalizeSummary(content) : null
}

function formatTodoLabel(args: ToolArgs, locale: AppLocale): string {
  if (!Array.isArray(args?.todos)) return translate(locale, 'toolCall.todo.updated')
  const todos = asObjectArray(args?.todos)
  const started = todos.find((todo) => normalizeStatus(todo.status) === 'in_progress')
  if (started) {
    const summary = todoSummary(started)
    return summary
      ? translate(locale, 'toolCall.todo.startedWithSummary', { summary })
      : translate(locale, 'toolCall.todo.started')
  }

  const completed = todos.filter((todo) => normalizeStatus(todo.status) === 'completed').at(-1)
  if (completed) {
    const summary = todoSummary(completed)
    return summary
      ? translate(locale, 'toolCall.todo.updatedWithSummary', { summary })
      : translate(locale, 'toolCall.todo.updated')
  }

  const summary = todoSummary(todos[0])
  return summary
    ? translate(locale, 'toolCall.todo.createWithSummary', { summary })
    : translate(locale, 'toolCall.todo.create')
}

function formatExploredLabel(args: ToolArgs, locale: AppLocale): string {
  const path = (args?.path as string | undefined) ?? (args?.pattern as string | undefined) ?? ''
  const filename = path ? getFilename(path) : ''
  return filename
    ? translate(locale, 'toolCall.explored', { filename })
    : translate(locale, 'toolCall.exploredFiles')
}

export function formatCollapsedToolLabel(
  item: ToolKindSource & Partial<Pick<ConversationItem, 'type' | 'pluginNamespace'>>,
  args: ToolArgs,
  locale: AppLocale
): string {
  const toolName = item.toolName ?? 'tool'
  const desktopOperation = resolveDesktopToolOperation(item, args)
  if (desktopOperation) return formatDesktopToolLabel(desktopOperation, 'completed', locale)
  const kind = resolveToolKind(item)
  const memory = resolveMemoryOperation(item)
  if (memory === 'recall') return formatMemoryRecallLabel(args, locale)
  if (memory === 'update') return translate(locale, 'toolCall.memory.updated.one')
  const skill = resolveSkillOperation(item)
  if (skill) return formatSkillOperationLabel(skill, locale)
  switch (kind) {
    case 'read':
      return formatReadFileLabel(args, locale) ?? formatExploredLabel(args, locale)
    case 'grep':
    case 'find':
    case 'explore':
      return formatExploredLabel(args, locale)
    case 'board': {
      const operation = resolveToolOperation(item)
      if (isBoardOperation(operation)) return formatBoardToolLabel(operation, args, locale, false)
      break
    }
    case 'todoWrite':
      return formatTodoLabel(args, locale)
    case 'requestUserInput':
      return formatRequestUserInputLabel(args, locale)
    case 'createPlan': {
      const planTitle = typeof args?.plan === 'string' ? extractPlanTitle(args.plan) : ''
      const fallbackTitle = typeof args?.title === 'string' ? args.title.trim() : ''
      const title = planTitle || fallbackTitle
      return title
        ? translate(locale, 'toolCall.plan.collapsedLabel', { title })
        : translate(locale, 'toolCall.plan.collapsedLabelFallback')
    }
    case 'workflow': {
      const name = typeof args?.name === 'string' ? args.name.trim() : ''
      return name
        ? translate(locale, 'toolCall.workflow.started', { name })
        : translate(locale, 'toolCall.workflow.startedGeneric')
    }
    case 'write':
    case 'edit': {
      const path = (args?.path as string | undefined) ?? ''
      const filename = path ? getFilename(path) : ''
      return filename
        ? translate(locale, 'toolCall.edited', { filename })
        : translate(locale, 'toolCall.editedFile')
    }
    case 'exec':
    case 'shell': {
      const rawCommand = typeof args?.command === 'string' ? args.command : undefined
      const cmd = formatShellCommandSummary(rawCommand) || toolName
      return translate(locale, 'toolCall.ran', { cmd })
    }
    case 'skillView':
      return formatSkillViewLabel(args, locale)
    case 'nodeRepl':
      return formatNodeReplLabel(item, args?.title, locale)
    case 'webSearch':
    case 'webFetch':
    case 'toolSearch': {
      const invocation = formatInvocationDisplay(kind, args, locale)
      if (invocation) return invocation
      break
    }
  }
  return translate(locale, 'toolCall.called', { toolName })
}

export interface ToolRowIcon {
  icon: LucideIcon
  tone?: 'warning'
  motion?: ToolActivityMotion
}

export function getToolRowIcon(
  item: Pick<ConversationItem, 'type' | 'toolName' | 'presentation' | 'source' | 'errorCode' | 'executionStatus'>
    & Partial<Pick<ConversationItem, 'pluginNamespace' | 'arguments' | 'mcpAppResourceUri' | 'structuredResult'>>
): ToolRowIcon {
  if (item.type === 'webSearch') return { icon: Globe, motion: 'web' }
  const desktopOperation = resolveDesktopToolOperation(item, item.arguments)
  if (desktopOperation) return { icon: getDesktopToolIcon(desktopOperation) }
  const kind = resolveToolKind(item)
  if (isShellCommandKind(kind) || kind === 'writeStdin') {
    if (item.errorCode === 'tool_approval_rejected') return { icon: ShieldAlert, tone: 'warning' }
    if (item.errorCode === 'tool_cancelled' || item.executionStatus === 'cancelled') return { icon: CircleStop }
    return { icon: TerminalGlyph, motion: 'command' }
  }
  if (kind === 'sendMessage') {
    const isMain = typeof item.arguments?.target === 'string' && item.arguments.target.trim().toLowerCase() === 'main'
    return { icon: isMain ? MessageSquareText : MessageSquare }
  }
  if (kind === 'toolSearch') return { icon: Search, motion: 'search' }
  if (kind === 'requestUserInput') return { icon: MessageCircleQuestionMark }
  if (kind === 'taskStop') return { icon: CircleStop }
  if (kind === 'channelMessage') return { icon: Send }
  if (kind === 'worktreeEnter' || kind === 'worktreeExit') return { icon: Split }
  if (resolveMemoryOperation(item) === 'update') return { icon: Brain }
  const exploreIcon = kind ? EXPLORE_ICONS[kind] : undefined
  if (exploreIcon) return exploreIcon
  if (kind === 'board') return { icon: MessagesSquare }
  if (kind === 'skillView') return { icon: BookOpen, motion: 'read' }
  if (kind === 'write' || kind === 'edit') return { icon: Pencil }
  if (kind === 'webSearch' || kind === 'webFetch') return { icon: Globe, motion: 'web' }
  if (kind === 'nodeRepl') {
    const surface = getNodeReplSurface(item)
    return { icon: surface === 'computer' ? Monitor : surface === 'browser' ? BrowserCursorGlyph : TerminalGlyph }
  }
  if (item.type === 'mcpToolCall' && /^ui:\/\//i.test(item.mcpAppResourceUri ?? '')) return { icon: AppWindow }
  return { icon: Wrench }
}

export function formatWorkflowFailureLabel(args: ToolArgs, locale: AppLocale): string {
  const name = typeof args?.name === 'string' ? args.name.trim() : ''
  return name
    ? translate(locale, 'toolCall.workflow.failed', { name })
    : translate(locale, 'toolCall.workflow.failedGeneric')
}

function formatGenericInvocation(item: ToolKindSource, args: ToolArgs): string | null {
  const toolName = item.toolName ?? 'tool'
  if (!args || Object.keys(args).length === 0) return null
  // Tools without a trusted presentation (MCP / external modules) never surface
  // raw argument JSON to the user; show only the tool name as a label.
  if (resolveToolKind(item) == null) {
    return toolName
  }
  const entries = Object.entries(args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
  return `${toolName}(${entries.join(', ')})`
}

export function formatExpandedInvocation(
  item: ToolKindSource,
  args: ToolArgs,
  locale: AppLocale
): string | null {
  const kind = resolveToolKind(item)
  switch (kind) {
    case 'read':
      return formatReadFileLabel(args, locale) ?? formatGenericInvocation(item, args)
    case 'todoWrite':
      return formatTodoLabel(args, locale)
    case 'requestUserInput':
      return formatRequestUserInputLabel(args, locale)
    case 'webSearch':
    case 'webFetch':
    case 'toolSearch':
      if (!invocationNeedsCallingPrefix(kind, args)) return formatInvocationDisplay(kind, args, locale)
      break
    case 'skillView':
      return formatSkillViewLabel(args, locale)
    case 'nodeRepl':
      return null
  }
  return formatGenericInvocation(item, args)
}

/** The authoritative failure signal for a tool call: execution status first, then the result payload. */
export function isToolExecutionFailure(item: ConversationItem): boolean {
  const executionFailed = item.executionStatus === 'failed'
    || item.executionStatus === 'cancelled'
    || (item.exitCode != null && item.exitCode !== 0)
  if (item.success === false || executionFailed) return true

  const parsedResult = parseToolResultObject(item.result)
  const resultStatus = readString(parsedResult, 'status')?.toLowerCase()
  if (resultStatus === 'timeout') return false
  return resultStatus === 'failed'
    || resultStatus === 'error'
    || resultStatus === 'cancelled'
    || resultStatus === 'canceled'
    || readString(parsedResult, 'error') != null
    || isStructuredError(parsedResult?.error)
}

function isStructuredError(value: unknown): boolean {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return false
  const error = value as Record<string, unknown>
  return readString(error, 'code') != null || readString(error, 'message') != null
}

export function parseToolResultObject(value: string | undefined): Record<string, unknown> | undefined {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    if (typeof parsed === 'string') {
      const nested = JSON.parse(parsed) as unknown
      return typeof nested === 'object' && nested != null ? nested as Record<string, unknown> : undefined
    }
    return typeof parsed === 'object' && parsed != null ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

function readString(source: Record<string, unknown> | undefined, key: string): string | null {
  const value = source?.[key]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

import type { MessageKey } from '../../../../shared/locales'
import { getChannelVisualMeta } from '../../ui/channelMeta'
import { OTHER_KEY, UNKNOWN_KEY } from './chartSeries'

export type TFn = (key: MessageKey | string, vars?: Record<string, string | number>) => string

export type UsageDimension = 'tokenType' | 'surface' | 'feature' | 'trigger' | 'model' | 'toolSource' | 'skill'

const SURFACE_KEYS: Record<string, MessageKey> = {
  'dotcraft-desktop': 'settings.usage.surface.desktop',
  'dotcraft-mobile': 'settings.usage.surface.mobile',
  cli: 'settings.usage.surface.cli',
  acp: 'settings.usage.surface.acp',
  automations: 'settings.usage.surface.automations',
  subagent: 'settings.usage.surface.subagent',
  dreams: 'settings.usage.feature.dreams'
}

const FEATURE_KEYS: Record<string, MessageKey> = {
  chat: 'settings.usage.feature.chat',
  agentCreatedChat: 'settings.usage.feature.agentCreatedChat',
  subagent: 'settings.usage.feature.subagent',
  sideChat: 'settings.usage.feature.sideChat',
  automation: 'settings.usage.feature.automation',
  promptSuggestion: 'settings.usage.feature.promptSuggestion',
  memoryExtraction: 'settings.usage.feature.memoryExtraction',
  dreams: 'settings.usage.feature.dreams',
  commitMessage: 'settings.usage.feature.commitMessage',
  agentBuilder: 'settings.usage.feature.agentBuilder'
}

const TRIGGER_KEYS: Record<string, MessageKey> = {
  user: 'settings.usage.trigger.user',
  nextStep: 'settings.usage.trigger.nextStep',
  agentCreateThread: 'settings.usage.trigger.agentCreateThread',
  agentSendMessage: 'settings.usage.trigger.agentSendMessage',
  conductorCheckIn: 'settings.usage.trigger.conductorCheckIn',
  automation: 'settings.usage.trigger.automation',
  goal: 'settings.usage.trigger.goal',
  kickoff: 'settings.usage.trigger.kickoff',
  sideChat: 'settings.usage.trigger.sideChat',
  app: 'settings.usage.trigger.app',
  mcpApp: 'settings.usage.trigger.mcpApp',
  visualization: 'settings.usage.trigger.visualization',
  subagentInput: 'settings.usage.trigger.subagentInput',
  subagentFollowupTask: 'settings.usage.trigger.subagentFollowupTask',
  subagentMailbox: 'settings.usage.trigger.subagentMailbox',
  terminal: 'settings.usage.trigger.terminal',
  subagent: 'settings.usage.trigger.subagent',
  workflow: 'settings.usage.trigger.workflow',
  thread: 'settings.usage.trigger.thread',
  promptSuggestion: 'settings.usage.feature.promptSuggestion',
  memoryExtraction: 'settings.usage.feature.memoryExtraction',
  dreams: 'settings.usage.feature.dreams',
  commitMessage: 'settings.usage.feature.commitMessage'
}

const TOKEN_TYPE_KEYS: Record<string, MessageKey> = {
  uncached: 'settings.usage.breakdown.fresh',
  cached: 'settings.usage.breakdown.cached',
  cacheWrite: 'settings.usage.breakdown.cacheWrite',
  output: 'settings.usage.breakdown.output'
}

export function surfaceLabel(t: TFn, channel: string): string {
  const key = channel.trim().toLowerCase()
  return Object.hasOwn(SURFACE_KEYS, key) ? t(SURFACE_KEYS[key]) : getChannelVisualMeta(channel).label
}

export function usageKeyLabel(
  t: TFn,
  dimension: UsageDimension,
  key: string,
  pluginName?: (pluginId: string) => string | null
): string {
  if (key === OTHER_KEY) return t('settings.usage.label.other')
  if (key === UNKNOWN_KEY) return t('settings.usage.label.unknown')
  switch (dimension) {
    case 'tokenType':
      return TOKEN_TYPE_KEYS[key] ? t(TOKEN_TYPE_KEYS[key]) : key
    case 'surface':
      return surfaceLabel(t, key)
    case 'feature':
      return Object.hasOwn(FEATURE_KEYS, key) ? t(FEATURE_KEYS[key]) : key
    case 'trigger':
      return Object.hasOwn(TRIGGER_KEYS, key) ? t(TRIGGER_KEYS[key]) : key
    case 'toolSource':
      if (key === 'builtin') return t('settings.usage.label.builtin')
      if (key === 'client') return t('settings.usage.label.client')
      if (key === 'binding') return t('settings.usage.label.binding')
      if (key.startsWith('mcp:')) return t('settings.usage.label.mcp', { server: key.slice(4) })
      if (key.startsWith('plugin:')) return pluginName?.(key.slice(7)) ?? key.slice(7)
      return key
    default:
      return key
  }
}

import type { ConversationItem } from '../types/conversation'
import { DESKTOP_THREAD_TOOL_NAMESPACE } from './threadToolDisplay'

export interface StartedServer {
  readonly name: string
  readonly url: string
  readonly serverId?: string
}

export function startedServer(item: ConversationItem): StartedServer | null {
  if (item.toolName !== 'StartServer' || item.pluginNamespace !== DESKTOP_THREAD_TOOL_NAMESPACE || item.success !== true) return null
  const result = item.structuredResult as (StartedServer & { reused?: boolean }) | undefined
  return result?.url && !result.reused ? result : null
}

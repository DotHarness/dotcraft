import { UPDATE_SPACE_TOOL_NAME, type ConductorSpaceChanges } from '../../shared/ownedThreads'
import type { ConversationItem } from '../types/conversation'
import { isDesktopToolNamespace } from './threadToolDisplay'

export function parseSpaceChange(item: ConversationItem): ConductorSpaceChanges | null {
  if (item.toolName !== UPDATE_SPACE_TOOL_NAME || !isDesktopToolNamespace(item.pluginNamespace)) return null
  if (item.status !== 'completed' || item.success === false) return null
  const changes = (item.structuredResult as { changes?: ConductorSpaceChanges } | undefined)?.changes
  return changes && Object.keys(changes).length > 0 ? changes : null
}

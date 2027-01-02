import { appIdFromMentionPath } from '../../shared/desktopApps'

export function mentionedApps(params: unknown): { threadId: string; appIds: string[] } | null {
  const { threadId, input } = (params ?? {}) as { threadId?: unknown; input?: unknown }
  if (typeof threadId !== 'string' || !Array.isArray(input)) return null
  const appIds = (input as Array<{ type?: unknown; path?: unknown } | null>).flatMap((part) => {
    const appId = part?.type === 'mentionRef' && typeof part.path === 'string' ? appIdFromMentionPath(part.path) : null
    return appId ? [appId] : []
  })
  return appIds.length > 0 ? { threadId, appIds } : null
}

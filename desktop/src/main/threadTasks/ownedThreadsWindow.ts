import { createChatFolderFromSettings } from '../chatFoldersIpc'
import { resolveDefaultChatWorkspacePath } from '../defaultChatWorkspace'
import { threadTaskConnection } from '../desktopRuntimeThreadTools'
import { readAppServerErrorFields } from '../../shared/appServerError'
import { readModelSelection, type ModelSelection } from '../../shared/modelPreference'
import { isConductorRecord, withConductorModel, type OwnedThreadRecord, type OwnedThreadRequest } from '../../shared/ownedThreads'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import { openThreadProject } from '../windows/windowThreadProjects'
import { clearOwnedThreadCheckInState } from './ownedThreadCheckIn'
import { readOwnedThread, type DesktopOwnedThreads } from './ownedThreads'

export function prewarmOwnedChannelMcp(ctx: DesktopWindowRuntime): void {
  if (ctx.runtimeIsStopping()) return
  if (!ctx.app?.ownedThreads?.list().some((record) => record.presentation === 'chat')) return
  void ctx.app.ownedChannelMcp?.ensureStarted().catch(() => {})
}

export async function ensureOwnedThread(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  request: OwnedThreadRequest
): Promise<OwnedThreadRecord> {
  const path = resolveDefaultChatWorkspacePath()
  const [entry, channelMcp] = await Promise.all([
    openThreadProject(ctx, { id: ctx.localProjectId(path), name: 'Chats', path }),
    request.presentation === 'chat' ? ctx.app.ownedChannelMcp.ensureStarted() : Promise.resolve(undefined)
  ])
  const connection = threadTaskConnection(entry.client, entry.workspacePath, ctx.desktopThreadToolOptions(entry))
  return ownedThreads.ensure(request, {
    workspacePath: entry.workspacePath,
    request: (method, params) => connection.request(method, params),
    createChatFolder: (firstMessage) => createChatFolderFromSettings(ctx.settings, firstMessage),
    ...(channelMcp ? { additionalMcpServers: [channelMcp] } : {})
  }, ctx.settings.conductorModel)
}

export async function applyConductorModel(ctx: DesktopWindowRuntime, value: unknown): Promise<ModelSelection | null> {
  const selection = readModelSelection(value)
  if (value != null && !selection) throw new Error('Invalid conductor model.')
  for (const { workspacePath, threadId, scope } of ctx.app.ownedThreads.list().filter(isConductorRecord)) {
    if (scope?.conductorModel) continue
    const { client } = await openThreadProject(ctx, { id: ctx.localProjectId(workspacePath), name: 'Chats', path: workspacePath })
    const thread = await readOwnedThread({ request: (method, params) => client.sendRequest(method, params) }, threadId)
    if (thread && thread.status !== 'archived') {
      await client.sendRequest('thread/config/update', {
        threadId,
        config: withConductorModel(thread.configuration ?? {}, selection)
      })
    }
  }
  return selection
}

export function setOwnedThreadPaused(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  threadId: string,
  paused: boolean
): OwnedThreadRecord | null {
  const previous = ownedThreads.findByThreadId(threadId)
  const updated = ownedThreads.setPaused(threadId, paused)
  if (!updated) return null
  if (previous?.paused === true && !paused) {
    ctx.app.tasks.linkedChats?.flushParent(threadId)
  }
  return updated
}

export async function deleteOwnedThread(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  threadId: string
): Promise<boolean> {
  const record = ownedThreads.findByThreadId(threadId)
  if (!record) return false
  const entry = await openThreadProject(ctx, { id: ctx.localProjectId(record.workspacePath), name: 'Chats', path: record.workspacePath })
  try {
    await entry.client.sendRequest('thread/delete', { threadId })
  } catch (error) {
    const { rpcCode, data } = readAppServerErrorFields(error)
    if (data?.code !== 'ThreadNotFound' && rpcCode !== -32010) throw error
  }
  ownedThreads.removeByThreadId(threadId)
  ctx.app.ownedChannels.clearThread(threadId)
  ctx.app.tasks.linkedChats?.removeForParent(threadId)
  clearOwnedThreadCheckInState(ctx, threadId)
  return true
}

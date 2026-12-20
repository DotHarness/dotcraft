import { createChatFolderFromSettings } from '../chatFoldersIpc'
import { resolveDefaultChatWorkspacePath } from '../defaultChatWorkspace'
import { threadTaskConnection } from '../desktopRuntimeThreadTools'
import { readAppServerErrorFields } from '../../shared/appServerError'
import type { OwnedThreadMemoryFile, OwnedThreadRecord, OwnedThreadRequest } from '../../shared/ownedThreads'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'
import { openThreadProject } from '../windows/windowThreadProjects'
import { clearOwnedThreadCheckInState } from './ownedThreadCheckIn'
import { syncHeldTasks } from './ownedThreadHold'
import { deleteOwnedThreadMemory, deleteOwnedThreadMemoryFile, ensureOwnedThreadMemory, listOwnedThreadMemory } from './ownedThreadMemory'
import type { DesktopOwnedThreads } from './ownedThreads'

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
  await ensureOwnedThreadMemory(request)
  return ownedThreads.ensure(request, {
    workspacePath: entry.workspacePath,
    request: (method, params) => connection.request(method, params),
    createChatFolder: (firstMessage) => createChatFolderFromSettings(ctx.settings, firstMessage),
    ...(channelMcp ? { additionalMcpServers: [channelMcp] } : {})
  })
}

type Request = <T = unknown>(method: string, params?: unknown) => Promise<T>

async function openRecord(ctx: DesktopWindowRuntime, record: OwnedThreadRecord): Promise<Request> {
  const path = record.workspacePath
  const entry: WorkspaceConnectionEntry = await openThreadProject(ctx, { id: ctx.localProjectId(path), name: 'Chats', path })
  return <T>(method: string, params?: unknown) => entry.client.sendRequest<T>(method, params)
}

export async function setOwnedThreadPaused(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  threadId: string,
  paused: boolean
): Promise<OwnedThreadRecord | null> {
  const previous = ownedThreads.findByThreadId(threadId)
  const updated = ownedThreads.setPaused(threadId, paused)
  if (!previous || !updated) return null
  if (previous.paused && !paused) ctx.app.tasks.linkedChats?.flushParent(threadId)
  await syncHeldTasks(ownedThreads, await openRecord(ctx, updated), threadId)
  return ownedThreads.findByThreadId(threadId) ?? null
}

/** Archived threads refuse changes to the tasks that target them, so tasks go on hold first and are released last. */
export async function setOwnedThreadArchived(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  threadId: string,
  archived: boolean
): Promise<OwnedThreadRecord | null> {
  const record = ownedThreads.findByThreadId(threadId)
  if (!record) return null
  const request = await openRecord(ctx, record)
  if (!archived) {
    await request('thread/unarchive', { threadId })
    ownedThreads.setArchived(threadId, false)
    await syncHeldTasks(ownedThreads, request, threadId)
    return ownedThreads.findByThreadId(threadId) ?? null
  }
  ownedThreads.setArchived(threadId, true)
  try {
    await syncHeldTasks(ownedThreads, request, threadId)
    await request('thread/archive', { threadId })
  } catch (error) {
    ownedThreads.setArchived(threadId, false)
    await syncHeldTasks(ownedThreads, request, threadId)
    throw error
  }
  ctx.app.markOwnedChannelRead(threadId)
  ctx.app.tasks.linkedChats?.removeForParent(threadId)
  clearOwnedThreadCheckInState(ctx, threadId)
  return ownedThreads.findByThreadId(threadId) ?? null
}

export async function listOwnedMemory(
  ownedThreads: DesktopOwnedThreads,
  threadId: string
): Promise<OwnedThreadMemoryFile[]> {
  const record = ownedThreads.findByThreadId(threadId)
  return record ? listOwnedThreadMemory(record) : []
}

export async function deleteOwnedMemoryFile(
  ownedThreads: DesktopOwnedThreads,
  threadId: string,
  fileName: string
): Promise<void> {
  const record = ownedThreads.findByThreadId(threadId)
  if (record) await deleteOwnedThreadMemoryFile(record, fileName)
}

export async function deleteOwnedThread(
  ctx: DesktopWindowRuntime,
  ownedThreads: DesktopOwnedThreads,
  threadId: string
): Promise<boolean> {
  const record = ownedThreads.findByThreadId(threadId)
  if (!record) return false
  const request = await openRecord(ctx, record)
  try {
    await request('thread/delete', { threadId })
  } catch (error) {
    const { rpcCode, data } = readAppServerErrorFields(error)
    if (data?.code !== 'ThreadNotFound' && rpcCode !== -32010) throw error
  }
  await deleteOwnedThreadMemory(record)
  ownedThreads.removeByThreadId(threadId)
  ctx.app.ownedChannels.clearThread(threadId)
  ctx.app.tasks.linkedChats?.removeForParent(threadId)
  clearOwnedThreadCheckInState(ctx, threadId)
  return true
}

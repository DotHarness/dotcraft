import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readAppServerErrorFields } from '../../shared/appServerError'
import {
  isAllProjectsConductor,
  isConductorRecord,
  withConductorModel,
  type ConductorScope,
  type OwnedThreadRecord,
  type OwnedThreadRequest
} from '../../shared/ownedThreads'
import { desktopIdentity } from './childThreads'

export interface OwnedThreadConnection {
  workspacePath: string
  request<T = unknown>(method: string, params?: unknown): Promise<T>
  createChatFolder(firstMessage: string): Promise<string>
  additionalMcpServers?: Array<{
    name: string
    enabled: boolean
    transport: 'streamableHttp'
    url: string
    headers?: Record<string, string>
  }>
}

interface ThreadReadResult {
  thread?: { id?: string; status?: string; configuration?: Record<string, unknown> | null }
}

export class DesktopOwnedThreads {
  private readonly records = new Map<string, OwnedThreadRecord>()
  private readonly pending = new Map<string, Promise<OwnedThreadRecord>>()

  constructor(private readonly filePath: string | null, private readonly onChanged?: (records: OwnedThreadRecord[]) => void) {
    if (!filePath) return
    try {
      const { records } = JSON.parse(readFileSync(filePath, 'utf8')) as { records: OwnedThreadRecord[] }
      for (const record of records) {
        if (record.pluginId && record.key && record.threadId) this.records.set(recordKey(record), record)
      }
    } catch {
      this.records.clear()
    }
  }

  list(): OwnedThreadRecord[] {
    return [...this.records.values()].map((record) => ({ ...record }))
  }

  findByThreadId(threadId: string): OwnedThreadRecord | undefined {
    for (const record of this.records.values()) {
      if (record.threadId === threadId) return { ...record }
    }
    return undefined
  }

  isPaused(threadId: string): boolean {
    for (const record of this.records.values()) {
      if (record.threadId === threadId) return record.paused === true
    }
    return false
  }

  setPaused(threadId: string, paused: boolean): OwnedThreadRecord | null {
    return this.patch(threadId, { paused: paused || undefined })
  }

  setArchived(threadId: string, archived: boolean): OwnedThreadRecord | null {
    return this.patch(threadId, { archived: archived || undefined })
  }

  setHeldTasks(threadId: string, taskIds: readonly string[]): OwnedThreadRecord | null {
    return this.patch(threadId, { heldTaskIds: taskIds.length > 0 ? [...taskIds] : undefined })
  }

  updateScope(threadId: string, scope: ConductorScope): OwnedThreadRecord | null {
    return this.patch(threadId, { scope, title: scope.name })
  }

  recordCheckIn(threadId: string, fingerprint: string): OwnedThreadRecord | null {
    return this.patch(threadId, { lastCheckIn: { checkedAt: new Date().toISOString(), fingerprint } })
  }

  private patch(threadId: string, patch: Partial<OwnedThreadRecord>): OwnedThreadRecord | null {
    for (const record of this.records.values()) {
      if (record.threadId !== threadId) continue
      const next = { ...record, ...patch }
      for (const key of Object.keys(patch) as Array<keyof OwnedThreadRecord>) {
        if (patch[key] === undefined) delete next[key]
      }
      return this.save(next)
    }
    return null
  }

  removeByThreadId(threadId: string): OwnedThreadRecord | null {
    for (const [key, record] of this.records.entries()) {
      if (record.threadId !== threadId) continue
      this.records.delete(key)
      this.persist()
      this.onChanged?.(this.list())
      return { ...record }
    }
    return null
  }

  ensure(request: OwnedThreadRequest, connection: OwnedThreadConnection): Promise<OwnedThreadRecord> {
    const key = recordKey(request)
    const existing = this.pending.get(key)
    if (existing) return existing
    const work = this.resolve(request, connection).finally(() => this.pending.delete(key))
    this.pending.set(key, work)
    return work
  }

  private async resolve(request: OwnedThreadRequest, connection: OwnedThreadConnection): Promise<OwnedThreadRecord> {
    const fingerprint = JSON.stringify(request.config)
    const record = this.records.get(recordKey(request))
    if (record?.archived) return { ...record }
    if (isAllProjectsConductor(request)) {
      const scope: ConductorScope = { ...(request.scope ?? record?.scope), name: request.title, projectIds: [] }
      delete scope.appearance
      request = { ...request, scope }
    }
    const conductor = isConductorRecord(request)
    const selection = conductor ? request.scope?.conductorModel ?? null : null
    if (record && record.workspacePath === connection.workspacePath) {
      const thread = await readOwnedThread(connection, record.threadId)
      if (thread && thread.status !== 'archived') {
        const modelChanged = conductor && !isDeepStrictEqual(record.scope?.conductorModel, request.scope?.conductorModel)
        const configChanged = record.fingerprint !== fingerprint
        if (configChanged || modelChanged) {
          const config = configChanged ? { ...thread.configuration, ...request.config } : thread.configuration ?? {}
          await connection.request('thread/config/update', {
            threadId: record.threadId,
            config: modelChanged ? withConductorModel(config, selection) : config
          })
        }
        return this.save(withRequestOptions({ ...record, space: request.space ?? null, title: request.title, fingerprint }, request))
      }
    }

    const result = await connection.request<ThreadReadResult>('thread/start', {
      identity: desktopIdentity(connection.workspacePath),
      historyMode: 'server',
      displayName: request.title,
      cwd: await connection.createChatFolder(request.title),
      config: selection ? withConductorModel(request.config, selection) : request.config,
      ...(connection.additionalMcpServers?.length ? { additionalMcpServers: connection.additionalMcpServers } : {})
    })
    const threadId = result.thread?.id
    if (!threadId) throw new Error('thread/start returned no thread.')
    return this.save(withRequestOptions({
      pluginId: request.pluginId,
      key: request.key,
      space: request.space ?? null,
      title: request.title,
      threadId,
      workspacePath: connection.workspacePath,
      fingerprint
    }, request))
  }

  private save(record: OwnedThreadRecord): OwnedThreadRecord {
    const previous = this.records.get(recordKey(record))
    this.records.set(recordKey(record), record)
    if (JSON.stringify(previous) === JSON.stringify(record)) return { ...record }
    this.persist()
    this.onChanged?.(this.list())
    return { ...record }
  }

  private persist(): void {
    if (!this.filePath) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify({ records: this.list() }), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[ownedThreads] failed to save owned threads', error)
    }
  }
}

function withRequestOptions(record: OwnedThreadRecord, request: OwnedThreadRequest): OwnedThreadRecord {
  const { presentation: _presentation, scope: _scope, ...rest } = record
  return {
    ...rest,
    ...(request.presentation ? { presentation: request.presentation } : {}),
    ...(request.scope ? { scope: request.scope } : {})
  }
}

async function readOwnedThread(connection: OwnedThreadConnection, threadId: string): Promise<ThreadReadResult['thread'] | null> {
  try {
    const { thread } = await connection.request<ThreadReadResult>('thread/read', { threadId })
    return thread ?? null
  } catch (error) {
    const { rpcCode, data } = readAppServerErrorFields(error)
    if (data?.code === 'ThreadNotFound' || rpcCode === -32010) return null
    throw error
  }
}

function recordKey({ pluginId, key }: Pick<OwnedThreadRecord, 'pluginId' | 'key'>): string {
  return JSON.stringify([pluginId, key])
}

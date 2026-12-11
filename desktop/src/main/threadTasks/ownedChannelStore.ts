import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { OwnedChannelMessage, OwnedChannelSnapshot } from '../../shared/ownedThreads'

interface StoredChannelThread {
  messages: OwnedChannelMessage[]
  unreadCount: number
}

interface PersistedChannels {
  threads: Record<string, StoredChannelThread>
}

export interface AppendOwnedChannelMessageInput {
  threadId: string
  turnId?: string
  callId?: string
  text: string
  markUnread: boolean
}

export interface AppendOwnedChannelMessageResult {
  message: OwnedChannelMessage
  unreadCount: number
  deduplicated: boolean
}

export class DesktopOwnedChannelStore {
  private readonly threads = new Map<string, StoredChannelThread>()

  constructor(
    private readonly filePath: string | null,
    private readonly onChanged?: (snapshot: OwnedChannelSnapshot) => void
  ) {
    if (!filePath) return
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<PersistedChannels>
      if (!parsed?.threads || typeof parsed.threads !== 'object') return
      for (const [threadId, entry] of Object.entries(parsed.threads)) {
        if (!threadId || !entry || !Array.isArray(entry.messages)) continue
        const messages = entry.messages
          .filter((item): item is OwnedChannelMessage =>
            Boolean(item && typeof item.id === 'string' && typeof item.text === 'string' && typeof item.createdAt === 'string'))
          .map((item) => ({
            id: item.id,
            threadId,
            ...(typeof item.turnId === 'string' && item.turnId ? { turnId: item.turnId } : {}),
            ...(typeof item.callId === 'string' && item.callId ? { callId: item.callId } : {}),
            text: item.text,
            createdAt: item.createdAt
          }))
        const unreadCount = typeof entry.unreadCount === 'number' && Number.isFinite(entry.unreadCount)
          ? Math.max(0, Math.floor(entry.unreadCount))
          : 0
        this.threads.set(threadId, { messages, unreadCount })
      }
    } catch {
      this.threads.clear()
    }
  }

  snapshot(threadId: string): OwnedChannelSnapshot {
    const entry = this.threads.get(threadId)
    return {
      threadId,
      messages: entry ? entry.messages.map((message) => ({ ...message })) : [],
      unreadCount: entry?.unreadCount ?? 0
    }
  }

  listSnapshots(): OwnedChannelSnapshot[] {
    return [...this.threads.keys()].map((threadId) => this.snapshot(threadId))
  }

  appendMessage(input: AppendOwnedChannelMessageInput): AppendOwnedChannelMessageResult {
    let entry = this.threads.get(input.threadId)
    if (!entry) {
      entry = { messages: [], unreadCount: 0 }
      this.threads.set(input.threadId, entry)
    }

    if (input.callId) {
      const existing = entry.messages.find((message) => message.callId === input.callId)
      if (existing) {
        return { message: { ...existing }, unreadCount: entry.unreadCount, deduplicated: true }
      }
    }

    const message: OwnedChannelMessage = {
      id: `ch_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      threadId: input.threadId,
      ...(input.turnId ? { turnId: input.turnId } : {}),
      ...(input.callId ? { callId: input.callId } : {}),
      text: input.text,
      createdAt: new Date().toISOString()
    }
    entry.messages.push(message)
    if (input.markUnread) entry.unreadCount += 1

    this.persist()
    this.onChanged?.(this.snapshot(input.threadId))
    return { message: { ...message }, unreadCount: entry.unreadCount, deduplicated: false }
  }

  markRead(threadId: string): boolean {
    const entry = this.threads.get(threadId)
    if (!entry || entry.unreadCount === 0) return false
    entry.unreadCount = 0
    this.persist()
    this.onChanged?.(this.snapshot(threadId))
    return true
  }

  clearThread(threadId: string): boolean {
    if (!this.threads.delete(threadId)) return false
    this.persist()
    this.onChanged?.({ threadId, messages: [], unreadCount: 0 })
    return true
  }

  private persist(): void {
    if (!this.filePath) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const payload: PersistedChannels = {
        threads: Object.fromEntries([...this.threads.entries()].map(([threadId, entry]) => [
          threadId,
          { messages: entry.messages, unreadCount: entry.unreadCount }
        ]))
      }
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify(payload), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[ownedChannels] failed to save owned channel state', error)
    }
  }
}

import type { Timers } from './backoff'
import { isLive } from './chatState'
import type { ChatHistory } from './history'
import { runningChats, stateOf, type ChatSummary, type ComputerAction, type ComputerState } from './state'
import type { Store } from './store'

const CHATS = 5
const SETTLE_MS = 500

export interface ChatReadAheadHost {
  store: Store<ComputerState, ComputerAction>
  timers: Timers
  foreground(): boolean
  isOpen(key: string): boolean
  read(chat: ChatSummary): Promise<ChatHistory>
}

export class ChatReadAhead {
  private browsing = false
  private reading = false
  private timer: unknown = null
  private seen: Pick<ComputerState, 'chats' | 'phases' | 'link' | 'syncing'> | null = null
  // Chats whose history came only from here, with the `updatedAt` it was read at. Any other history is never replaced.
  private readonly held = new Map<string, string>()
  private readonly failed = new Map<string, string>()

  constructor(private readonly host: ChatReadAheadHost) {}

  browse(on: boolean): void {
    this.browsing = on
    this.seen = null
    if (on) this.changed()
    else this.cancel()
  }

  opened(key: string): void {
    this.held.delete(key)
  }

  changed(): void {
    const { chats, phases, link, syncing } = this.host.store.getState()
    if (link !== 'online') this.failed.clear()
    if (!this.browsing) return
    const seen = this.seen
    if (seen && seen.chats === chats && seen.phases === phases && seen.link === link && seen.syncing === syncing) return
    this.seen = { chats, phases, link, syncing }
    if (this.reading || this.timer !== null || !this.next()) return
    this.timer = this.host.timers.setTimeout(() => {
      this.timer = null
      void this.run()
    }, SETTLE_MS)
  }

  private cancel(): void {
    if (this.timer !== null) this.host.timers.clearTimeout(this.timer)
    this.timer = null
  }

  private async run(): Promise<void> {
    this.reading = true
    for (let chat = this.next(); chat; chat = this.next()) await this.load(chat)
    this.reading = false
  }

  private async load(chat: ChatSummary): Promise<void> {
    const version = chat.updatedAt ?? ''
    try {
      const history = await this.host.read(chat)
      if (!this.host.store.getState()?.chats[chat.key] || !this.replaceable(chat.key)) return
      this.held.set(chat.key, version)
      this.host.store.dispatch({ type: 'detailLoading', key: chat.key })
      this.host.store.dispatch({ type: 'detailPreview', key: chat.key, history })
    } catch {
      this.failed.set(chat.key, version)
    }
  }

  private next(): ChatSummary | undefined {
    const state = this.host.store.getState()
    if (!this.browsing || !this.host.foreground() || !state || state.link !== 'online' || state.syncing) return undefined
    return runningChats(state)
      .filter((chat) => !chat.archived)
      .slice(0, CHATS)
      .find((chat) => state.phases[chat.projectId] === 'ready' && this.wants(chat))
  }

  private wants(chat: ChatSummary): boolean {
    const version = chat.updatedAt ?? ''
    if (this.held.get(chat.key) === version || this.failed.get(chat.key) === version || !this.replaceable(chat.key)) return false
    return !this.held.has(chat.key) || !isLive(stateOf(chat))
  }

  private replaceable(key: string): boolean {
    if (this.host.isOpen(key)) return false
    return this.held.has(key) || !this.host.store.getState().details[key]?.history.items.length
  }
}

import { isOwnedChannelThreadId } from '../../shared/ownedThreads'
import type { AdditionalMcpServerConfig } from '../repl/nodeReplMcpBindings'

export interface OwnedChannelMcpProvider {
  prepare(): Promise<unknown> | undefined
  getServerConfig(): AdditionalMcpServerConfig | undefined
  getRevision(): string
}

let provider: OwnedChannelMcpProvider | null = null

export function registerOwnedChannelMcpProvider(next: OwnedChannelMcpProvider | null): void {
  provider = next
}

export function prepareOwnedChannelMcp(): Promise<unknown> | undefined {
  return provider?.prepare()
}

export function getOwnedChannelMcpServer(threadId: string | null | undefined): AdditionalMcpServerConfig | undefined {
  if (!provider || !isOwnedChannelThreadId(threadId)) return undefined
  return provider.getServerConfig()
}

export function getOwnedChannelMcpRevision(threadId: string | null | undefined): string {
  if (!provider || !isOwnedChannelThreadId(threadId)) return ''
  return provider.getRevision()
}

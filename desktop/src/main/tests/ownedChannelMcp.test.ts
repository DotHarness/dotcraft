import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  OWNED_CHANNEL_MCP_SERVER,
  OWNED_CHANNEL_NO_REPLY_TOOL,
  OWNED_CHANNEL_REPLY_TOOL,
  setOwnedChannelThreadIds
} from '../../shared/ownedThreads'
import { sendDesktopAppServerRequest } from '../desktopRuntimeThreadTools'
import { registerOwnedChannelMcpProvider } from '../threadTasks/ownedChannelBindings'
import { DesktopOwnedChannelStore } from '../threadTasks/ownedChannelStore'
import { OwnedChannelMcpServer } from '../threadTasks/ownedChannelMcpServer'

const tempDirs: string[] = []
const servers: OwnedChannelMcpServer[] = []

function makeTempFile(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'dotcraft-owned-channel-'))
  tempDirs.push(dir)
  return join(dir, name)
}

afterEach(async () => {
  registerOwnedChannelMcpProvider(null)
  setOwnedChannelThreadIds([])
  while (servers.length > 0) {
    await servers.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('DesktopOwnedChannelStore', () => {
  it('persists messages, deduplicates by callId, and tracks unread state', () => {
    const filePath = makeTempFile('owned-channels.json')
    const changes: number[] = []
    const store = new DesktopOwnedChannelStore(filePath, (snapshot) => changes.push(snapshot.unreadCount))

    const first = store.appendMessage({
      threadId: 'conductor',
      turnId: 'turn-1',
      callId: 'call-1',
      text: 'Two chats finished.',
      markUnread: true
    })
    expect(first.deduplicated).toBe(false)
    expect(first.unreadCount).toBe(1)

    const duplicate = store.appendMessage({
      threadId: 'conductor',
      turnId: 'turn-1',
      callId: 'call-1',
      text: 'Two chats finished.',
      markUnread: true
    })
    expect(duplicate.deduplicated).toBe(true)
    expect(duplicate.message.id).toBe(first.message.id)
    expect(duplicate.unreadCount).toBe(1)

    const reloaded = new DesktopOwnedChannelStore(filePath)
    expect(reloaded.snapshot('conductor')).toEqual({
      threadId: 'conductor',
      messages: [first.message],
      unreadCount: 1
    })

    expect(reloaded.markRead('conductor')).toBe(true)
    expect(reloaded.markRead('conductor')).toBe(false)
    expect(reloaded.snapshot('conductor').unreadCount).toBe(0)

    expect(reloaded.clearThread('conductor')).toBe(true)
    expect(reloaded.snapshot('conductor')).toEqual({
      threadId: 'conductor',
      messages: [],
      unreadCount: 0
    })
    expect(changes).toEqual([1])
  })
})

describe('OwnedChannelMcpServer', () => {
  it('delivers replies via MCP and keeps no_reply_needed silent', async () => {
    const store = new DesktopOwnedChannelStore(null)
    const onReply = vi.fn((invocation) => {
      const result = store.appendMessage({ ...invocation, markUnread: true })
      return { messageId: result.message.id }
    })
    const server = new OwnedChannelMcpServer({ onReply })
    servers.push(server)
    const config = await server.ensureStarted()

    expect(config.name).toBe(OWNED_CHANNEL_MCP_SERVER)
    expect(config.transport).toBe('streamableHttp')

    const unauth = await fetch(config.url, { method: 'POST', body: '{}' })
    expect(unauth.status).toBe(401)

    const client = new Client({ name: 'test-client', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: { headers: config.headers }
    })
    await client.connect(transport)

    try {
      const tools = await client.listTools()
      expect(tools.tools.map((tool) => tool.name)).toEqual([OWNED_CHANNEL_REPLY_TOOL, OWNED_CHANNEL_NO_REPLY_TOOL])

      const silent = await client.callTool({
        name: OWNED_CHANNEL_NO_REPLY_TOOL,
        arguments: {},
        _meta: { 'dotcraft/callContext': { threadId: 'conductor', turnId: 'turn-silent', callId: 'call-silent' } }
      })
      expect(silent.isError).toBeFalsy()
      expect(onReply).not.toHaveBeenCalled()
      expect(store.snapshot('conductor')).toEqual({ threadId: 'conductor', messages: [], unreadCount: 0 })

      const delivered = await client.callTool({
        name: OWNED_CHANNEL_REPLY_TOOL,
        arguments: { text: 'Release build passed.' },
        _meta: { 'dotcraft/callContext': { threadId: 'conductor', turnId: 'turn-reply', callId: 'call-reply' } }
      })
      expect(delivered.isError).toBeFalsy()
      expect(onReply).toHaveBeenCalledOnce()
      const snapshot = store.snapshot('conductor')
      expect(snapshot.unreadCount).toBe(1)
      expect(snapshot.messages).toHaveLength(1)
      expect(snapshot.messages[0]).toMatchObject({
        threadId: 'conductor',
        turnId: 'turn-reply',
        callId: 'call-reply',
        text: 'Release build passed.'
      })

      const emptyText = await client.callTool({
        name: OWNED_CHANNEL_REPLY_TOOL,
        arguments: { text: '   ' },
        _meta: { 'dotcraft/callContext': { threadId: 'conductor', turnId: 'turn-empty', callId: 'call-empty' } }
      })
      expect(emptyText.isError).toBe(true)

      const subagentCall = await client.callTool({
        name: OWNED_CHANNEL_REPLY_TOOL,
        arguments: { text: 'From subagent' },
        _meta: { 'dotcraft/callContext': { threadId: 'conductor', turnId: 'turn-sub', callId: 'call-sub', isSubagent: true } }
      })
      expect(subagentCall.isError).toBe(true)
      expect(store.snapshot('conductor').messages).toHaveLength(1)
    } finally {
      await client.close()
    }
  })

  it('attaches the channel MCP server only to owned channel threads, never ordinary threads', async () => {
    const server = new OwnedChannelMcpServer({ onReply: () => ({ messageId: 'ch-1' }) })
    servers.push(server)
    registerOwnedChannelMcpProvider({
      prepare: () => server.ensureStarted(),
      getServerConfig: () => server.getServerConfig(),
      getRevision: () => server.getRevision()
    })
    setOwnedChannelThreadIds(['conductor-thread'])

    const calls: Array<{ method: string; params: Record<string, unknown> }> = []
    const client = {
      sendRequest: vi.fn(async (method: string, params?: unknown) => {
        calls.push({ method, params: (params ?? {}) as Record<string, unknown> })
        return {}
      })
    }

    await sendDesktopAppServerRequest(client, 'turn/start', { threadId: 'ordinary-thread', input: [] }, undefined, { supportsDynamicToolRebind: true })
    await sendDesktopAppServerRequest(client, 'turn/start', { threadId: 'conductor-thread', input: [] }, undefined, { supportsDynamicToolRebind: true })

    const ordinaryResume = calls.find((call) => call.method === 'thread/resume' && call.params.threadId === 'ordinary-thread')
    const conductorResume = calls.find((call) => call.method === 'thread/resume' && call.params.threadId === 'conductor-thread')

    expect(ordinaryResume?.params.additionalMcpServers).toBeUndefined()
    expect(conductorResume?.params.additionalMcpServers).toEqual([
      expect.objectContaining({ name: OWNED_CHANNEL_MCP_SERVER, transport: 'streamableHttp', enabled: true })
    ])
  })
})

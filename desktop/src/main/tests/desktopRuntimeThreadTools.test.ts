import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STANDALONE_CHAT_INSTRUCTIONS } from '../../shared/chatFolders'
import { TASK_LIST_INSTRUCTIONS, withTaskListInstructions } from '../../shared/taskListInstructions'
import {
  DESKTOP_CONVERSATION_TOOL_NAMESPACE,
  DESKTOP_THREAD_TOOL_NAMESPACE,
  DESKTOP_THREAD_COORDINATION_CONTEXT_KEY,
  buildDesktopThreadDynamicTools,
  handleDesktopRuntimeThreadToolCall,
  hasDesktopThreadTools,
  sendDesktopAppServerRequest,
  type AppServerRequestClient
} from '../desktopRuntimeThreadTools'

type RequestHandler = (method: string, params?: unknown, timeoutMs?: number | null) => Promise<unknown>

function createClient(handler: RequestHandler): AppServerRequestClient {
  const sendRequest = vi.fn(handler) as unknown as AppServerRequestClient['sendRequest']
  return {
    sendRequest
  }
}

describe('desktop runtime thread tools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('declares Desktop thread tools on thread/start and remembers the created binding', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread-1' } }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(client, 'thread/start', {
      identity: { channelName: 'dotcraft-desktop' },
      historyMode: 'server'
    })
    await sendDesktopAppServerRequest(client, 'turn/start', {
      threadId: 'thread-1',
      input: [{ type: 'text', text: 'hello' }]
    }, undefined, {
      supportsDynamicToolRebind: true
    })

    const startCall = vi.mocked(client.sendRequest).mock.calls[0]
    expect(startCall[0]).toBe('thread/start')
    expect(startCall[1]).toEqual(expect.objectContaining({
      additionalContext: expect.objectContaining({
        [DESKTOP_THREAD_COORDINATION_CONTEXT_KEY]: expect.objectContaining({
          kind: 'application',
          value: expect.stringContaining('CreateThread')
        })
      }),
      config: { codeModeExcludedNamespaces: [DESKTOP_CONVERSATION_TOOL_NAMESPACE] },
      dynamicTools: expect.arrayContaining([
        expect.objectContaining({
          type: 'namespace',
          name: DESKTOP_CONVERSATION_TOOL_NAMESPACE,
          tools: expect.arrayContaining([
            expect.objectContaining({ type: 'function', name: 'CreateThread' }),
            expect.objectContaining({ type: 'function', name: 'WrapUp' })
          ])
        }),
        expect.objectContaining({
          type: 'namespace',
          name: DESKTOP_THREAD_TOOL_NAMESPACE,
          tools: expect.arrayContaining([
            expect.objectContaining({ type: 'function', name: 'ListThreads' }),
            expect.objectContaining({
              type: 'function', name: 'StartServer', deferLoading: true,
              approval: expect.objectContaining({ targetArgument: 'name' })
            }),
            ...['ListServers', 'StopServer', 'ReadServerLogs'].map(name =>
              expect.objectContaining({ type: 'function', name, deferLoading: true }))
          ])
        })
      ])
    }))
    expect(vi.mocked(client.sendRequest).mock.calls.map((call) => call[0])).toEqual([
      'thread/start',
      'turn/start'
    ])
  })

  it('reports the Desktop thread tools for started threads, or for any thread when rebind is supported', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread-started' } }
      if (method === 'worktree/createAndStart') return { thread: { id: 'thread-worktree' }, worktree: {} }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(client, 'thread/start', { identity: { channelName: 'dotcraft-desktop' } })
    await sendDesktopAppServerRequest(client, 'worktree/createAndStart', { identity: { channelName: 'dotcraft-desktop' } })

    expect(vi.mocked(client.sendRequest).mock.calls[1][1]).toMatchObject({
      config: { codeModeExcludedNamespaces: ['desktop_conversation'] },
      dynamicTools: [expect.objectContaining({ name: 'desktop_conversation' }), expect.objectContaining({ name: 'desktop' })]
    })
    expect(hasDesktopThreadTools(client, 'thread-started', {})).toBe(true)
    expect(hasDesktopThreadTools(client, 'thread-worktree', {})).toBe(true)
    expect(hasDesktopThreadTools(client, 'thread-other', {})).toBe(false)
    expect(hasDesktopThreadTools(client, 'thread-other', { supportsDynamicToolRebind: true })).toBe(true)
  })

  it('keeps Desktop thread tools off ephemeral helper threads, including their turns', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'helper-1' } }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } }
      throw new Error(`unexpected ${method}`)
    })
    const params = { identity: { channelName: 'dotcraft-desktop' }, ephemeral: true, config: { mcpServers: [] } }

    await sendDesktopAppServerRequest(client, 'thread/start', params)
    await sendDesktopAppServerRequest(client, 'turn/start', {
      threadId: 'helper-1',
      input: [{ type: 'text', text: 'name this' }]
    }, undefined, { supportsDynamicToolRebind: true })

    const calls = vi.mocked(client.sendRequest).mock.calls
    expect(calls.map((call) => call[0])).toEqual(['thread/start', 'turn/start'])
    expect(calls[0][1]).toEqual(params)
  })

  it('declares Desktop thread tools as deferred, keeping ReadTerminal and WrapUp always loaded', () => {
    const tools = buildDesktopThreadDynamicTools()

    expect(tools.map((tool) => tool.type === 'namespace' ? tool.name : null)).toEqual([
      DESKTOP_CONVERSATION_TOOL_NAMESPACE,
      DESKTOP_THREAD_TOOL_NAMESPACE
    ])
    const [conversation, desktop] = tools
    if (conversation.type !== 'namespace' || desktop.type !== 'namespace') throw new Error('Expected namespace declarations')
    expect(conversation.tools.map((tool) => tool.name)).toEqual(['CreateThread', 'DismissProposal', 'WrapUp', 'ActivatePlugin', 'CreateProject'])
    expect([...conversation.tools, ...desktop.tools].filter((tool) => tool.deferLoading !== true).map((tool) => tool.name)).toEqual(['WrapUp', 'ReadTerminal'])
    expect(desktop.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      'ListProjects', 'StopThread', 'SetThreadPinned', 'ReadThread', 'SearchThreadMessages', 'ListThreadItems', 'ReadThreadItem', 'ListTerminalTabs'
    ]))

    const [remoteConversation] = buildDesktopThreadDynamicTools(false)
    if (remoteConversation.type !== 'namespace') throw new Error('Expected namespace declaration')
    expect(remoteConversation.tools.map((tool) => tool.name)).toEqual(['CreateThread', 'DismissProposal', 'WrapUp', 'ActivatePlugin'])
  })

  it('rejects server callbacks on a remote connection without querying its thread', async () => {
    const client = createClient(async () => { throw new Error('Unexpected request') })
    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE, threadId: 'remote', tool: 'StartServer', arguments: { name: 'web' }
    }, '/remote/project', { remote: true })
    expect(result).toMatchObject({ success: false, errorCode: 'DevServersUnavailable' })
    expect(client.sendRequest).not.toHaveBeenCalled()
  })

  it('rebinds Desktop thread tools before sending a turn on an older thread', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/resume') return { thread: { id: 'thread-old' } }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(client, 'turn/start', {
      threadId: 'thread-old',
      input: [{ type: 'text', text: 'continue' }]
    }, undefined, {
      supportsDynamicToolRebind: true
    })

    const calls = vi.mocked(client.sendRequest).mock.calls
    expect(calls[0][0]).toBe('thread/resume')
    expect(calls[0][1]).toEqual(expect.objectContaining({
      threadId: 'thread-old',
      additionalContext: expect.objectContaining({
        [DESKTOP_THREAD_COORDINATION_CONTEXT_KEY]: expect.objectContaining({
          kind: 'application',
          value: expect.stringContaining('SendMessageToThread')
        })
      }),
      dynamicTools: expect.arrayContaining([
        expect.objectContaining({
          type: 'namespace',
          name: DESKTOP_THREAD_TOOL_NAMESPACE,
          tools: expect.arrayContaining([
            expect.objectContaining({ name: 'SendMessageToThread' })
          ])
        })
      ])
    }))
    expect(calls[1][0]).toBe('turn/start')
  })

  it('rebinds before opening a historical visualization, with a plain resume when dynamic rebind is unavailable', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/resume') return { thread: { id: 'thread-old' } }
      if (method === 'visualization/view/open') return { viewHandle: 'view-1', fragment: '<div />' }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(client, 'visualization/view/open', {
      threadId: 'thread-old', turnId: 'turn-1', itemId: 'item-1', path: 'chart.html'
    }, undefined, { supportsDynamicToolRebind: true })

    const calls = vi.mocked(client.sendRequest).mock.calls
    expect(calls.map(call => call[0])).toEqual(['thread/resume', 'visualization/view/open'])
    expect(calls[0][1]).toEqual(expect.objectContaining({
      threadId: 'thread-old',
      dynamicTools: expect.arrayContaining([expect.objectContaining({ name: DESKTOP_THREAD_TOOL_NAMESPACE })]),
      additionalContext: expect.objectContaining({ [DESKTOP_THREAD_COORDINATION_CONTEXT_KEY]: expect.anything() })
    }))

    const plainClient = createClient(async (method) => {
      if (method === 'thread/resume') return { thread: { id: 'thread-old' } }
      if (method === 'visualization/view/open') return { viewHandle: 'view-1' }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(plainClient, 'visualization/view/open', {
      threadId: 'thread-old', turnId: 'turn-1', itemId: 'item-1', path: 'chart.html'
    })

    expect(vi.mocked(plainClient.sendRequest).mock.calls[0]).toEqual(['thread/resume', { threadId: 'thread-old' }, undefined])
  })

  it('shares one visualization resume across concurrent opens in the same thread', async () => {
    let finishResume!: () => void
    const resumePending = new Promise<void>(resolve => { finishResume = resolve })
    const client = createClient(async (method) => {
      if (method === 'thread/resume') {
        await resumePending
        return { thread: { id: 'thread-old' } }
      }
      if (method === 'visualization/view/open') return { viewHandle: 'view-1' }
      throw new Error(`unexpected ${method}`)
    })

    const first = sendDesktopAppServerRequest(client, 'visualization/view/open', {
      threadId: 'thread-old', turnId: 'turn-1', itemId: 'item-1', path: 'one.html'
    })
    const second = sendDesktopAppServerRequest(client, 'visualization/view/open', {
      threadId: 'thread-old', turnId: 'turn-1', itemId: 'item-2', path: 'two.html'
    })
    await Promise.resolve()
    expect(vi.mocked(client.sendRequest).mock.calls.filter(call => call[0] === 'thread/resume')).toHaveLength(1)

    finishResume()
    await Promise.all([first, second])
    expect(vi.mocked(client.sendRequest).mock.calls.map(call => call[0])).toEqual([
      'thread/resume', 'visualization/view/open', 'visualization/view/open'
    ])
  })

  it('does not eagerly bind visualizations during thread/read and retries a failed on-demand resume', async () => {
    let resumeAttempts = 0
    const client = createClient(async (method) => {
      if (method === 'thread/read') return { thread: { id: 'thread-old' } }
      if (method === 'thread/resume') {
        resumeAttempts++
        if (resumeAttempts === 1) throw new Error('connection changed')
        return { thread: { id: 'thread-old' } }
      }
      if (method === 'visualization/view/open') return { viewHandle: 'view-1' }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(client, 'thread/read', { threadId: 'thread-old', includeTurns: true })
    expect(vi.mocked(client.sendRequest).mock.calls.map(call => call[0])).toEqual(['thread/read'])

    const openParams = { threadId: 'thread-old', turnId: 'turn-1', itemId: 'item-1', path: 'chart.html' }
    await expect(sendDesktopAppServerRequest(client, 'visualization/view/open', openParams)).rejects.toThrow('connection changed')
    await expect(sendDesktopAppServerRequest(client, 'visualization/view/open', openParams)).resolves.toEqual({ viewHandle: 'view-1' })
    expect(resumeAttempts).toBe(2)
  })

  it('reuses start binding on one client and rebinds after the client changes', async () => {
    const firstClient = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread-1' } }
      if (method === 'visualization/view/open') return { viewHandle: 'view-1' }
      throw new Error(`unexpected ${method}`)
    })
    const secondClient = createClient(async (method) => {
      if (method === 'thread/resume') return { thread: { id: 'thread-1' } }
      if (method === 'visualization/view/open') return { viewHandle: 'view-2' }
      throw new Error(`unexpected ${method}`)
    })
    const openParams = { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1', path: 'chart.html' }

    await sendDesktopAppServerRequest(firstClient, 'thread/start', { identity: { channelName: 'dotcraft-desktop' } })
    await sendDesktopAppServerRequest(firstClient, 'visualization/view/open', openParams)
    expect(vi.mocked(firstClient.sendRequest).mock.calls.map(call => call[0])).toEqual([
      'thread/start', 'visualization/view/open'
    ])

    await sendDesktopAppServerRequest(secondClient, 'visualization/view/open', openParams)
    expect(vi.mocked(secondClient.sendRequest).mock.calls.map(call => call[0])).toEqual([
      'thread/resume', 'visualization/view/open'
    ])
  })

  it('preserves non-Desktop runtime additional context when declaring thread tools', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread-1' } }
      throw new Error(`unexpected ${method}`)
    })

    await sendDesktopAppServerRequest(client, 'thread/start', {
      identity: { channelName: 'dotcraft-desktop' },
      additionalContext: {
        'sample.runtime': { kind: 'application', value: 'keep me' }
      }
    })

    const startCall = vi.mocked(client.sendRequest).mock.calls[0]
    expect(startCall[1]).toEqual(expect.objectContaining({
      additionalContext: expect.objectContaining({
        'sample.runtime': { kind: 'application', value: 'keep me' },
        [DESKTOP_THREAD_COORDINATION_CONTEXT_KEY]: expect.objectContaining({
          kind: 'application'
        })
      })
    }))
  })

  it('handles ListThreads through thread/list with Desktop identity', async () => {
    const client = createClient(async (method, params) => {
      expect(method).toBe('thread/list')
      expect(params).toEqual(expect.objectContaining({
        identity: expect.objectContaining({
          channelName: 'dotcraft-desktop',
          workspacePath: 'F:\\examples\\workspace'
        }),
        scope: 'workspace',
        includeSubAgents: false,
        includeArchived: false,
        limit: 5,
        query: 'login'
      }))
      return {
        data: [
          {
            id: 'thread-1',
            displayName: 'Fix login',
            status: 'active',
            originChannel: 'dotcraft-desktop',
            createdAt: '2026-06-01T00:00:00Z',
            lastActiveAt: '2026-06-01T00:01:00Z'
          }
        ],
        nextCursor: 'cursor-2',
        totalMatched: 2
      }
    })

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'ListThreads',
      arguments: { query: 'login', limit: 5 }
    }, 'F:\\examples\\workspace')

    expect(result?.success).toBe(true)
    expect(result?.structuredContent).toEqual(expect.objectContaining({
      count: 1,
      threads: [expect.objectContaining({ id: 'thread-1', displayName: 'Fix login' })],
      nextCursor: 'cursor-2',
      totalMatched: 2
    }))
  })

  it('passes CreateThread model and calling thread through thread/start', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread-1', displayName: 'Research' } }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } }
      throw new Error(`unexpected ${method}`)
    })
    const startParams = () => vi.mocked(client.sendRequest).mock.calls.filter((call) => call[0] === 'thread/start').map((call) => call[1])

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_CONVERSATION_TOOL_NAMESPACE,
      tool: 'CreateThread',
      threadId: 'thread-parent',
      arguments: { initiation: 'userAsked', title: 'Research', prompt: 'start', model: 'gpt-5', reasoningEffort: 'ultra' }
    }, 'F:\\examples\\workspace')
    await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_CONVERSATION_TOOL_NAMESPACE,
      tool: 'CreateThread',
      arguments: { initiation: 'userAsked', title: 'Start', prompt: 'start' }
    }, 'F:\\examples\\workspace')

    expect(result?.success).toBe(true)
    expect(startParams()[0]).toEqual(expect.objectContaining({
      displayName: 'Research',
      spawnedFromThreadId: 'thread-parent',
      config: {
        developerInstructions: TASK_LIST_INSTRUCTIONS,
        model: 'gpt-5',
        reasoning: {
          enabled: true,
          effort: 'ultra',
          output: 'full'
        },
        codeModeExcludedNamespaces: [DESKTOP_CONVERSATION_TOOL_NAMESPACE]
      }
    }))
    expect(startParams()[1]).not.toHaveProperty('spawnedFromThreadId')
  })

  it('starts CreateThread in a chat folder when the host provides one', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/start') return { thread: { id: 'thread-chat' } }
      if (method === 'turn/start') return { turn: { id: 'turn-1' } }
      throw new Error(`unexpected ${method}`)
    })
    const createChatFolder = vi.fn(async () => '/docs/DotCraft/2026-10-11/plan-a-trip')

    await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_CONVERSATION_TOOL_NAMESPACE,
      tool: 'CreateThread',
      arguments: { initiation: 'userAsked', title: 'Trip', prompt: 'Plan a trip' }
    }, '/home/me/.craft/workspaces/chats', { createChatFolder })

    expect(createChatFolder).toHaveBeenCalledWith('Plan a trip')
    const startCall = vi.mocked(client.sendRequest).mock.calls.find((call) => call[0] === 'thread/start')
    expect(startCall?.[1]).toEqual(expect.objectContaining({
      cwd: '/docs/DotCraft/2026-10-11/plan-a-trip',
      identity: expect.objectContaining({ workspacePath: '/home/me/.craft/workspaces/chats' }),
      config: { developerInstructions: withTaskListInstructions(STANDALONE_CHAT_INSTRUCTIONS), codeModeExcludedNamespaces: [DESKTOP_CONVERSATION_TOOL_NAMESPACE] }
    }))
    const turnCall = vi.mocked(client.sendRequest).mock.calls.find((call) => call[0] === 'turn/start')
    expect(turnCall?.[1]).not.toHaveProperty('cwd')
  })

  it('reports a started follow-up from one admission request with model and reasoning', async () => {
    const client = createClient(async (method) => {
      if (method === 'turn/startOrEnqueue') return { turn: { id: 'turn-new' } }
      throw new Error(`unexpected ${method}`)
    })

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'SendMessageToThread',
      arguments: { threadId: 'thread-1', prompt: 'follow up', model: 'model-b', reasoningEffort: 'ultra' }
    }, 'F:\\examples\\workspace', {
      supportsDynamicToolRebind: true
    })

    expect(result?.success).toBe(true)
    expect(result?.structuredContent).toEqual(expect.objectContaining({
      threadId: 'thread-1',
      accepted: true,
      queued: false,
      turn: { id: 'turn-new' }
    }))
    expect(vi.mocked(client.sendRequest).mock.calls.map(([method, params]) => [method, params])).toEqual([
      ['turn/startOrEnqueue', {
        threadId: 'thread-1',
        input: [expect.objectContaining({ type: 'contextRef' }), { type: 'text', text: 'follow up' }],
        turnTrigger: 'agentSendMessage',
        model: 'model-b',
        reasoning: { enabled: true, effort: 'ultra' }
      }]
    ])
  })

  it('does not fall back to steering on a target that lacks follow-up admission', async () => {
    const client = createClient(async (method) => {
      if (method === 'turn/startOrEnqueue') throw Object.assign(new Error('Method not found'), { rpcCode: -32601 })
      throw new Error(`unexpected ${method}`)
    })

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'SendMessageToThread',
      arguments: { threadId: 'thread-1', prompt: 'follow up' }
    }, 'F:\\examples\\workspace')

    expect(result).toMatchObject({ success: false, errorCode: 'ThreadManagementUnavailable' })
    expect(vi.mocked(client.sendRequest).mock.calls.map(([method]) => method)).toEqual(['turn/startOrEnqueue'])
  })

  it('rejects empty model selections and ignores other namespaces without requests', async () => {
    const client = createClient(async () => {
      throw new Error('should not be called')
    })

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'SendMessageToThread',
      arguments: { threadId: 'thread-1', prompt: 'follow up', model: ' ' }
    }, 'F:\\examples\\workspace')
    const ignored = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: 'other',
      tool: 'ListThreads',
      arguments: {}
    }, 'F:\\examples\\workspace')

    expect(result).toEqual(expect.objectContaining({
      success: false,
      errorCode: 'InvalidArguments'
    }))
    expect(ignored).toBeUndefined()
    expect(client.sendRequest).not.toHaveBeenCalled()
  })

  it('pins a non-archived top-level thread and unpins without reading the target thread', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/read') {
        return {
          thread: {
            id: 'thread-1',
            status: 'active',
            source: { kind: 'user' },
            originChannel: 'dotcraft-desktop'
          }
        }
      }
      throw new Error(`unexpected ${method}`)
    })
    const settingsHost = {
      getSettings: vi.fn(() => ({
        pinnedThreadIdsByWorkspace: {
          'F:\\examples\\workspace': ['thread-old']
        }
      })),
      updateSettings: vi.fn(async () => {}),
      onPinnedThreadIdsChanged: vi.fn()
    }

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'SetThreadPinned',
      arguments: { threadId: 'thread-1', pinned: true }
    }, 'F:\\examples\\workspace', { settingsHost })

    expect(result?.success).toBe(true)
    expect(settingsHost.updateSettings).toHaveBeenCalledWith({
      pinnedThreadIdsByWorkspace: {
        'f:/examples/workspace': ['thread-1', 'thread-old']
      }
    })
    expect(settingsHost.onPinnedThreadIdsChanged).toHaveBeenCalledWith('f:/examples/workspace', ['thread-1', 'thread-old'])

    const unpinClient = createClient(async () => {
      throw new Error('should not be called')
    })
    const unpinSettings = {
      getSettings: vi.fn(() => ({
        pinnedThreadIdsByWorkspace: {
          'F:\\examples\\workspace': ['thread-1', 'thread-old']
        }
      })),
      updateSettings: vi.fn(async () => {}),
      onPinnedThreadIdsChanged: vi.fn()
    }

    const unpinned = await handleDesktopRuntimeThreadToolCall(unpinClient, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'SetThreadPinned',
      arguments: { threadId: 'thread-1', pinned: false }
    }, 'F:\\examples\\workspace', { settingsHost: unpinSettings })

    expect(unpinned?.success).toBe(true)
    expect(unpinClient.sendRequest).not.toHaveBeenCalled()
    expect(unpinSettings.updateSettings).toHaveBeenCalledWith({
      pinnedThreadIdsByWorkspace: {
        'f:/examples/workspace': ['thread-old']
      }
    })
  })

  it('rejects subagent child threads when pinning', async () => {
    const client = createClient(async (method) => {
      if (method === 'thread/read') {
        return {
          thread: {
            id: 'thread-child',
            status: 'active',
            source: { kind: 'subagent' },
            originChannel: 'subagent'
          }
        }
      }
      throw new Error(`unexpected ${method}`)
    })
    const settingsHost = {
      getSettings: vi.fn(() => ({})),
      updateSettings: vi.fn(async () => {}),
      onPinnedThreadIdsChanged: vi.fn()
    }

    const result = await handleDesktopRuntimeThreadToolCall(client, {
      namespace: DESKTOP_THREAD_TOOL_NAMESPACE,
      tool: 'SetThreadPinned',
      arguments: { threadId: 'thread-child', pinned: true }
    }, 'F:\\examples\\workspace', { settingsHost })

    expect(result).toEqual(expect.objectContaining({
      success: false,
      errorCode: 'TargetUnsupported'
    }))
    expect(settingsHost.updateSettings).not.toHaveBeenCalled()
  })
})

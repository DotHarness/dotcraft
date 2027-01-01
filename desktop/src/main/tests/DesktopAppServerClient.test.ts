import { PassThrough } from 'stream'
import { once } from 'events'
import { createInterface } from 'readline'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopAppServerClient } from '../DesktopAppServerClient'

describe('DesktopAppServerClient', () => {
  let fromServer: PassThrough
  let toServer: PassThrough
  let client: DesktopAppServerClient
  let outbound: AsyncIterator<string>

  beforeEach(() => {
    fromServer = new PassThrough()
    toServer = new PassThrough()
    outbound = createInterface({ input: toServer, crlfDelay: Infinity })[Symbol.asyncIterator]()
    client = new DesktopAppServerClient(fromServer, toServer)
  })

  afterEach(() => client.dispose())

  async function readRequest(): Promise<Record<string, unknown>> {
    const line = await outbound.next()
    expect(line.done).toBe(false)
    return JSON.parse(line.value!) as Record<string, unknown>
  }

  function push(message: Record<string, unknown>): void {
    fromServer.write(`${JSON.stringify(message)}\n`)
  }

  it('uses the Desktop initialization profile and sends initialized afterward', async () => {
    expect(client.connectionId).toBeNull()
    const pending = client.initialize('1.2.3')
    const request = await readRequest()
    expect(request.method).toBe('initialize')
    expect(request.params).toMatchObject({
      clientInfo: { name: 'dotcraft-desktop', title: 'DotCraft', version: '1.2.3' },
      capabilities: {
        approvalSupport: true,
        requestUserInputSupport: true,
        backgroundTerminals: true
      }
    })
    push({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        serverInfo: { name: 'dotcraft', version: '1', protocolVersion: '1' },
        capabilities: { threadManagement: true, pluginManagement: true },
        dashboardUrl: 'http://127.0.0.1:1234/'
      }
    })
    expect((await readRequest()).method).toBe('initialized')
    const result = await pending
    expect(result.capabilities.pluginManagement).toBe(true)
    expect(result.dashboardUrl).toBe('http://127.0.0.1:1234/')
    const connectionId = client.connectionId
    expect(connectionId).toEqual(expect.any(String))
    await client.releaseViewAttachments()
    expect(client.connectionId).toBe(connectionId)
    client.dispose()
    expect(client.connectionId).toBeNull()
  })

  it('invalidates the source identity on disconnect and assigns a new lifetime after reconnect', async () => {
    vi.useFakeTimers()
    let reader: { resolve(message: Record<string, unknown>): void; reject(error: Error): void } | null = null
    const incoming: Record<string, unknown>[] = []
    const enqueue = (message: Record<string, unknown>): void => {
      const pending = reader
      reader = null
      if (pending) pending.resolve(message)
      else incoming.push(message)
    }
    const fail = (error: Error): void => {
      const pending = reader
      reader = null
      pending?.reject(error)
    }
    const remote = new DesktopAppServerClient({
      readMessage: () => incoming.length ? Promise.resolve(incoming.shift()!)
        : new Promise<Record<string, unknown>>((resolve, reject) => { reader = { resolve, reject } }),
      writeMessage: async message => {
        if (message.method === 'initialize') enqueue({ jsonrpc: '2.0', id: message.id,
          result: { serverInfo: { name: 'fixture', version: '1' }, capabilities: {} } })
      },
      connect: async () => {},
      close: async () => { fail(new Error('closed')) }
    }, undefined, { autoReconnect: true })
    try {
      await remote.initialize()
      const first = remote.connectionId
      const closed = once(remote, 'close')
      const reconnected = once(remote, 'reconnected')
      fail(new Error('connection lost'))
      await closed
      expect(remote.connectionId).toBeNull()
      await vi.runOnlyPendingTimersAsync()
      await reconnected
      expect(remote.connectionId).toEqual(expect.any(String))
      expect(remote.connectionId).not.toBe(first)
    } finally {
      remote.dispose()
      vi.useRealTimers()
    }
  })

  it('waits for an archive response beyond the default request deadline', async () => {
    vi.useFakeTimers()
    try {
      const pending = client.sendRequest('thread/archive', { threadId: 'thread' })
      const outcome = pending.then(value => ({ value }), error => ({ error }))
      const request = await readRequest()
      await vi.advanceTimersByTimeAsync(31_000)
      push({ jsonrpc: '2.0', id: request.id, result: {} })
      expect(await outcome).toEqual({ value: {} })
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses an extended timeout for thread/resume while keeping thread/turns/list on the default deadline', async () => {
    vi.useFakeTimers()
    try {
      const resume = client.sendRequest('thread/resume', { threadId: 'thread-slow' })
      const resumeOutcome = resume.then(value => ({ value }), error => ({ error }))
      const resumeReq = await readRequest()

      const list = client.sendRequest('thread/turns/list', { threadId: 'thread-slow', limit: 5 })
      const listOutcome = list.then(value => ({ value }), error => ({ error }))
      await readRequest()

      await vi.advanceTimersByTimeAsync(31_000)
      const listResult = await listOutcome
      expect('error' in listResult && listResult.error instanceof Error ? listResult.error.message : '').toMatch(/timed out/i)

      await vi.advanceTimersByTimeAsync(45_000)
      const resumePayload = { thread: { id: 'thread-slow' }, currentState: { turnId: null, pendingRequests: [] } }
      push({ jsonrpc: '2.0', id: resumeReq.id, result: resumePayload })
      expect(await resumeOutcome).toEqual({ value: resumePayload })
    } finally {
      vi.useRealTimers()
    }
  })

  it('forwards raw notifications and server requests without blocking JSON-RPC', async () => {
    const notifications: Array<[string, unknown]> = []
    client.onNotification((method, params) => notifications.push([method, params]))
    client.onServerRequest(async (method, params) => ({ method, params }))

    push({ jsonrpc: '2.0', method: 'extension/unknown', params: { value: 1 } })
    push({ jsonrpc: '2.0', id: 'request-1', method: 'extension/request', params: { value: 2 } })

    const response = await readRequest()
    expect(notifications).toEqual([['extension/unknown', { value: 1 }]])
    expect(response).toEqual({
      jsonrpc: '2.0',
      id: 'request-1',
      result: { method: 'extension/request', params: { value: 2 } }
    })
  })

  it('passes the original request ID and cancellation to concurrent handlers', async () => {
    const pending = new Map<string | number, { signal: AbortSignal; resolve(value: unknown): void }>()
    let requestsStarted!: () => void
    const started = new Promise<void>(resolve => { requestsStarted = resolve })
    client.onServerRequest((_method, _params, id, signal) => new Promise(resolve => {
      pending.set(id, { signal, resolve })
      if (pending.size === 2) requestsStarted()
    }))
    push({ jsonrpc: '2.0', id: 101, method: 'mcpServer/elicitation/request', params: { threadId: 'A' } })
    push({ jsonrpc: '2.0', id: 102, method: 'mcpServer/elicitation/request', params: { threadId: 'B' } })
    await started
    const notified = once(client, 'notification')
    push({ jsonrpc: '2.0', method: 'serverRequest/resolved', params: { threadId: 'A', requestId: 101 } })
    await notified
    expect(pending.get(101)?.signal.aborted).toBe(true)
    expect(pending.get(102)?.signal.aborted).toBe(false)
    pending.get(101)!.resolve({ action: 'accept', content: { stale: true } })
    pending.get(102)!.resolve({ action: 'accept', content: { project: 'B' } })
    expect(await readRequest()).toEqual({ jsonrpc: '2.0', id: 102, result: { action: 'accept', content: { project: 'B' } } })
    const marker = client.sendRequest('fixture/marker')
    const request = await readRequest()
    expect(request.method).toBe('fixture/marker')
    push({ jsonrpc: '2.0', id: request.id, result: {} })
    await marker
  })

  it('holds the wire subscription through UI unsubscribe and releases it at browser turn end', async () => {
    const retain = client.retainBrowserTurn('thread', 'turn')
    expect(client.hasRetainedThreadAttachments).toBe(true)
    const subscribe = await readRequest()
    expect(subscribe).toMatchObject({ method: 'thread/resume', params: { threadId: 'thread' } })
    const detach = client.sendRequest('thread/unsubscribe', { threadId: 'thread' })
    push({ jsonrpc: '2.0', id: subscribe.id, result: { currentState: { turnId: 'turn', turnStatus: 'running' } } })
    await expect(retain).resolves.toBe(true)
    await expect(detach).resolves.toEqual({})
    const release = client.releaseBrowserTurn('thread', 'turn')
    const unsubscribe = await readRequest()
    expect(unsubscribe).toMatchObject({ method: 'thread/unsubscribe', params: { threadId: 'thread' } })
    push({ jsonrpc: '2.0', id: unsubscribe.id, result: {} })
    await release
    expect(client.hasRetainedThreadAttachments).toBe(false)
    await client.releaseBrowserTurn('thread', 'turn')
    const next = client.sendRequest('fixture/next', {})
    const request = await readRequest()
    expect(request.method).toBe('fixture/next')
    push({ jsonrpc: '2.0', id: request.id, result: {} })
    await next
  })

  it('coalesces identical in-flight read requests and invalidates coalescing after mutations', async () => {
    const first = client.sendRequest('plugin/list', { includeDisabled: true, scope: 'workspace' })
    const second = client.sendRequest('plugin/list', { scope: 'workspace', includeDisabled: true })
    const wire = await readRequest()
    expect(wire.method).toBe('plugin/list')

    const mutation = client.sendRequest('plugin/install', { id: 'demo' })
    const mutationWire = await readRequest()
    expect(mutationWire.method).toBe('plugin/install')

    const third = client.sendRequest('plugin/list', { includeDisabled: true, scope: 'workspace' })
    const thirdWire = await readRequest()
    expect(thirdWire.method).toBe('plugin/list')

    push({ jsonrpc: '2.0', id: wire.id, result: { rev: 1 } })
    push({ jsonrpc: '2.0', id: mutationWire.id, result: { ok: true } })
    push({ jsonrpc: '2.0', id: thirdWire.id, result: { rev: 2 } })

    await expect(first).resolves.toEqual({ rev: 1 })
    await expect(second).resolves.toEqual({ rev: 1 })
    await expect(mutation).resolves.toEqual({ ok: true })
    await expect(third).resolves.toEqual({ rev: 2 })
  })

  it('coalesces identical in-flight provider/auth/usage reads and invalidates coalescing on turn completion', async () => {
    const first = client.sendRequest('provider/auth/usage', { providerId: 'agy' })
    const second = client.sendRequest('provider/auth/usage', { providerId: 'agy' })
    const wire = await readRequest()
    expect(wire.method).toBe('provider/auth/usage')

    let afterTurn!: Promise<unknown>
    const notified = new Promise<void>(resolve => {
      client.onNotification((method) => {
        if (method !== 'turn/completed') return
        afterTurn = client.sendRequest('provider/auth/usage', { providerId: 'agy' })
        resolve()
      })
    })
    push({ jsonrpc: '2.0', method: 'turn/completed', params: { turn: { id: 't1', threadId: 'th1', status: 'completed' } } })
    await notified
    const afterTurnWire = await readRequest()
    expect(afterTurnWire.method).toBe('provider/auth/usage')
    expect(afterTurnWire.id).not.toBe(wire.id)

    push({ jsonrpc: '2.0', id: wire.id, result: { available: true, fetchedAt: '1' } })
    push({ jsonrpc: '2.0', id: afterTurnWire.id, result: { available: true, fetchedAt: '2' } })

    await expect(first).resolves.toEqual({ available: true, fetchedAt: '1' })
    await expect(second).resolves.toEqual({ available: true, fetchedAt: '1' })
    await expect(afterTurn).resolves.toEqual({ available: true, fetchedAt: '2' })
  })

  it('defers background catalog requests while a critical thread/resume request is in flight', async () => {
    const resume = client.sendRequest('thread/resume', { threadId: 't-1' })
    const resumeWire = await readRequest()
    expect(resumeWire.method).toBe('thread/resume')

    const plugins = client.sendRequest('plugin/list', { includeDisabled: true })
    const models = client.sendRequest('model/list', {})
    const interactive = client.sendRequest('thread/read', { threadId: 't-1' })

    // Interactive request dispatches immediately while background requests wait for critical resume.
    const nextWire = await readRequest()
    expect(nextWire.method).toBe('thread/read')

    push({ jsonrpc: '2.0', id: nextWire.id, result: { thread: { id: 't-1' } } })
    await expect(interactive).resolves.toEqual({ thread: { id: 't-1' } })

    push({
      jsonrpc: '2.0',
      id: resumeWire.id,
      result: { thread: { id: 't-1' }, currentState: { turnId: null, turnStatus: 'idle' } }
    })
    await expect(resume).resolves.toMatchObject({ thread: { id: 't-1' } })

    const bg1 = await readRequest()
    const bg2 = await readRequest()
    expect([bg1.method, bg2.method].sort()).toEqual(['model/list', 'plugin/list'])
    push({ jsonrpc: '2.0', id: bg1.id, result: { ok: 1 } })
    push({ jsonrpc: '2.0', id: bg2.id, result: { ok: 2 } })
    await expect(plugins).resolves.toBeDefined()
    await expect(models).resolves.toBeDefined()
  })

  it('coalesces renderer-style reads carrying onResponse and onError hooks and queues automation/list', async () => {
    const resume = client.sendRequest('thread/resume', { threadId: 't-2' })
    const resumeWire = await readRequest()
    expect(resumeWire.method).toBe('thread/resume')

    const okCallbacks: unknown[] = []
    const errCallbacks: unknown[] = []
    const auto1 = client.sendRequest('automation/list', { scope: 'workspace' }, undefined, undefined,
      result => okCallbacks.push(result), error => errCallbacks.push(error))
    const auto2 = client.sendRequest('automation/list', { scope: 'workspace' }, undefined, undefined,
      result => okCallbacks.push(result), error => errCallbacks.push(error))

    const err1Callbacks: unknown[] = []
    const err2Callbacks: unknown[] = []
    const read1 = client.sendRequest('thread/read', { threadId: 't-err' }, undefined, undefined,
      undefined, error => err1Callbacks.push(error))
    const read2 = client.sendRequest('thread/read', { threadId: 't-err' }, undefined, undefined,
      undefined, error => err2Callbacks.push(error))

    const readWire = await readRequest()
    expect(readWire.method).toBe('thread/read')
    push({ jsonrpc: '2.0', id: readWire.id, error: { code: -32010, message: 'Thread not found' } })
    await expect(read1).rejects.toThrow(/Thread not found/)
    await expect(read2).rejects.toThrow(/Thread not found/)
    expect(err1Callbacks).toHaveLength(1)
    expect(err2Callbacks).toHaveLength(1)

    push({
      jsonrpc: '2.0',
      id: resumeWire.id,
      result: { thread: { id: 't-2' }, currentState: { turnId: null, turnStatus: 'idle' } }
    })
    await resume

    const autoWire = await readRequest()
    expect(autoWire.method).toBe('automation/list')
    push({ jsonrpc: '2.0', id: autoWire.id, result: { automations: [] } })
    await expect(auto1).resolves.toEqual({ automations: [] })
    await expect(auto2).resolves.toEqual({ automations: [] })
    expect(okCallbacks).toEqual([{ automations: [] }, { automations: [] }])
    expect(errCallbacks).toEqual([])
  })

  it('expires queued background requests before sending them when their deadline elapses', async () => {
    vi.useFakeTimers()
    try {
      const resume = client.sendRequest('thread/resume', { threadId: 't-slow' }, null)
      const resumeWire = await readRequest()
      expect(resumeWire.method).toBe('thread/resume')

      const expiredErrors: unknown[] = []
      const providerList = client.sendRequest('provider/list', {}, 1_000, undefined, undefined,
        error => expiredErrors.push(error))
      const outcome = providerList.then(value => ({ value }), error => ({ error }))

      await vi.advanceTimersByTimeAsync(1_000)
      const settled = await outcome
      expect('error' in settled).toBe(true)
      expect(expiredErrors).toHaveLength(1)

      push({
        jsonrpc: '2.0',
        id: resumeWire.id,
        result: { thread: { id: 't-slow' }, currentState: { turnId: null, turnStatus: 'idle' } }
      })
      await resume

      const marker = client.sendRequest('fixture/after-expire', {})
      const nextWire = await readRequest()
      expect(nextWire.method).toBe('fixture/after-expire')
      push({ jsonrpc: '2.0', id: nextWire.id, result: {} })
      await marker
    } finally {
      vi.useRealTimers()
    }
  })

  it('invalidates in-flight MCP catalog reads before forwarding mcpServer/startupStatus/updated', async () => {
    const firstList = client.sendRequest('mcp/list', {})
    const firstStatus = client.sendRequest('mcpServerStatus/list', {})
    const wireList1 = await readRequest()
    const wireStatus1 = await readRequest()
    expect(wireList1.method).toBe('mcp/list')
    expect(wireStatus1.method).toBe('mcpServerStatus/list')

    let refreshedList!: Promise<unknown>
    let refreshedStatus!: Promise<unknown>
    const notified = new Promise<void>(resolve => {
      client.onNotification((method) => {
        if (method !== 'mcpServer/startupStatus/updated') return
        refreshedList = client.sendRequest('mcp/list', {})
        refreshedStatus = client.sendRequest('mcpServerStatus/list', {})
        resolve()
      })
    })

    push({ jsonrpc: '2.0', method: 'mcpServer/startupStatus/updated', params: { status: 'ready' } })
    await notified

    const wireList2 = await readRequest()
    const wireStatus2 = await readRequest()
    expect(wireList2.method).toBe('mcp/list')
    expect(wireStatus2.method).toBe('mcpServerStatus/list')
    expect(wireList2.id).not.toBe(wireList1.id)
    expect(wireStatus2.id).not.toBe(wireStatus1.id)

    push({ jsonrpc: '2.0', id: wireList1.id, result: { rev: 1 } })
    push({ jsonrpc: '2.0', id: wireStatus1.id, result: { rev: 1 } })
    push({ jsonrpc: '2.0', id: wireList2.id, result: { rev: 2 } })
    push({ jsonrpc: '2.0', id: wireStatus2.id, result: { rev: 2 } })

    await expect(firstList).resolves.toEqual({ rev: 1 })
    await expect(firstStatus).resolves.toEqual({ rev: 1 })
    await expect(refreshedList).resolves.toEqual({ rev: 2 })
    await expect(refreshedStatus).resolves.toEqual({ rev: 2 })
  })

  it('enforces independent deadlines for coalesced callers and subtracts queue wait from wire budget', async () => {
    vi.useFakeTimers()
    try {
      const resume = client.sendRequest('thread/resume', { threadId: 't-budget' }, null)
      const resumeWire = await readRequest()
      expect(resumeWire.method).toBe('thread/resume')

      const shortCall = client.sendRequest('provider/list', {}, 1_000)
      const shortOutcome = shortCall.then(value => ({ value }), error => ({ error }))
      const longCall = client.sendRequest('provider/list', {}, 5_000)
      const longOutcome = longCall.then(value => ({ value }), error => ({ error }))

      await vi.advanceTimersByTimeAsync(1_000)
      expect('error' in (await shortOutcome)).toBe(true)

      await vi.advanceTimersByTimeAsync(2_000)
      push({
        jsonrpc: '2.0',
        id: resumeWire.id,
        result: { thread: { id: 't-budget' }, currentState: { turnId: null, turnStatus: 'idle' } }
      })
      await resume

      const providerWire = await readRequest()
      expect(providerWire.method).toBe('provider/list')
      await vi.advanceTimersByTimeAsync(2_000)
      expect('error' in (await longOutcome)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shares an already-dispatched read across staggered equal-timeout callers and redispatches if the first times out', async () => {
    vi.useFakeTimers()
    try {
      const first = client.sendRequest('thread/image/read', { threadId: 't-1', turnId: 'u-1', itemId: 'i-1', index: 0 }, 1_000)
      const firstOutcome = first.then(value => ({ value }), error => ({ error }))
      const wire1 = await readRequest()
      expect(wire1.method).toBe('thread/image/read')

      await vi.advanceTimersByTimeAsync(200)
      const second = client.sendRequest('thread/image/read', { threadId: 't-1', turnId: 'u-1', itemId: 'i-1', index: 0 }, 1_000)

      await vi.advanceTimersByTimeAsync(200)
      push({ jsonrpc: '2.0', id: wire1.id, result: { dataBase64: 'QQ==', mediaType: 'image/png' } })
      expect(await firstOutcome).toEqual({ value: { dataBase64: 'QQ==', mediaType: 'image/png' } })
      await expect(second).resolves.toEqual({ dataBase64: 'QQ==', mediaType: 'image/png' })

      const slow1 = client.sendRequest('thread/image/read', { threadId: 't-1', turnId: 'u-1', itemId: 'i-2', index: 0 }, 1_000)
      const slow1Outcome = slow1.then(value => ({ value }), error => ({ error }))
      const slowWire1 = await readRequest()

      await vi.advanceTimersByTimeAsync(400)
      const slow2 = client.sendRequest('thread/image/read', { threadId: 't-1', turnId: 'u-1', itemId: 'i-2', index: 0 }, 1_000)

      await vi.advanceTimersByTimeAsync(600)
      expect('error' in (await slow1Outcome)).toBe(true)

      const slowWire2 = await readRequest()
      expect(slowWire2.id).not.toBe(slowWire1.id)
      push({ jsonrpc: '2.0', id: slowWire2.id, result: { dataBase64: 'Qg==', mediaType: 'image/png' } })
      await expect(slow2).resolves.toEqual({ dataBase64: 'Qg==', mediaType: 'image/png' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('prevents a warm thread/resume that timed out while serialized from attaching the thread', async () => {
    vi.useFakeTimers()
    try {
      const first = client.sendRequest('thread/resume', { threadId: 't-warm' }, null, 'warm')
      const wire1 = await readRequest()
      expect(wire1.method).toBe('thread/resume')

      const second = client.sendRequest('thread/resume', { threadId: 't-warm' }, 1_000, 'warm')
      const secondOutcome = second.then(value => ({ value }), error => ({ error }))

      await vi.advanceTimersByTimeAsync(1_000)
      expect('error' in (await secondOutcome)).toBe(true)

      push({ jsonrpc: '2.0', id: wire1.id, error: { code: -32000, message: 'failed' } })
      await expect(first).rejects.toThrow(/failed/)

      const marker = client.sendRequest('fixture/after-warm-timeout', {})
      const nextWire = await readRequest()
      expect(nextWire.method).toBe('fixture/after-warm-timeout')
      push({ jsonrpc: '2.0', id: nextWire.id, result: {} })
      await marker
      expect(client.hasWarmThread('t-warm')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('invalidates in-flight catalog reads on config/changed notifications', async () => {
    const first = client.sendRequest('mcpServerStatus/list', {})
    const wire1 = await readRequest()
    expect(wire1.method).toBe('mcpServerStatus/list')

    let refreshed!: Promise<unknown>
    const notified = new Promise<void>(resolve => {
      client.onNotification((method) => {
        if (method !== 'config/changed') return
        refreshed = client.sendRequest('mcpServerStatus/list', {})
        resolve()
      })
    })

    push({ jsonrpc: '2.0', method: 'config/changed', params: { regions: ['mcp'] } })
    await notified

    const wire2 = await readRequest()
    expect(wire2.method).toBe('mcpServerStatus/list')
    expect(wire2.id).not.toBe(wire1.id)

    push({ jsonrpc: '2.0', id: wire1.id, result: { rev: 1 } })
    push({ jsonrpc: '2.0', id: wire2.id, result: { rev: 2 } })
    await expect(first).resolves.toEqual({ rev: 1 })
    await expect(refreshed).resolves.toEqual({ rev: 2 })
  })

  it('does not retry a coalesced read when the server returns a JSON-RPC error mentioning timed out', async () => {
    const errors: unknown[] = []
    const pending = client.sendRequest('model/list', {}, null, undefined, undefined, error => errors.push(error))
    const wire = await readRequest()
    expect(wire.method).toBe('model/list')

    push({ jsonrpc: '2.0', id: wire.id, error: { code: -32000, message: 'Upstream model catalog timed out' } })
    await expect(pending).rejects.toThrow(/timed out/)
    expect(errors).toHaveLength(1)

    const marker = client.sendRequest('fixture/after-server-timeout', {})
    const nextWire = await readRequest()
    expect(nextWire.method).toBe('fixture/after-server-timeout')
    push({ jsonrpc: '2.0', id: nextWire.id, result: {} })
    await marker
  })
})

import nodeProcess from 'node:process'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeBrowserManager } from './helpers/replBrowserFixture'
import { createReplWorkerFixture } from './helpers/replWorkerFixture'
import { NodeReplManager } from '../nodeReplManager'

const { mockedAppPath } = vi.hoisted(() => ({
  mockedAppPath: process.cwd()
}))

vi.mock('electron', () => ({
  app: { getAppPath: () => mockedAppPath },
  BrowserWindow: vi.fn()
}))

const workerFixture = createReplWorkerFixture()
afterAll(() => workerFixture.dispose())

const browserSetup = `
  const { setupBrowserRuntime } = await import(dotcraft.browserClientPath)
  const agent = await setupBrowserRuntime({ backend: "iab" })
`

describe('NodeReplManager', () => {
  const initialCwd = nodeProcess.cwd()
  const owner = { isDestroyed: () => false, webContents: { id: 1 } } as Electron.BrowserWindow
  const managers: NodeReplManager[] = []
  const browserManagers: Array<ReturnType<typeof createFakeBrowserManager>> = []
  const createManager = (browserManager = createFakeBrowserManager(), computerUse?: unknown) => {
    const manager = new NodeReplManager(browserManager as never, workerFixture.fork, computerUse as never)
    managers.push(manager)
    browserManagers.push(browserManager)
    return { manager, browserManager }
  }

  afterEach(async () => {
    if (nodeProcess.cwd() !== initialCwd) nodeProcess.chdir(initialCwd)
    await Promise.all(managers.map((manager) => manager.disposeAll()))
    await Promise.all(browserManagers.map((manager) => manager.closeBackendForTests()))
    managers.length = 0
    browserManagers.length = 0
  })

  it('disposing one window preserves another window\'s interpreter state', async () => {
    const { manager } = createManager()
    const first = { isDestroyed: () => false, webContents: { id: 11 } } as Electron.BrowserWindow
    const second = { isDestroyed: () => false, webContents: { id: 22 } } as Electron.BrowserWindow
    await manager.evaluate(first, { threadId: 'owner-one', code: 'let retained = 1' })
    await manager.evaluate(second, { threadId: 'owner-two', code: 'let retained = 2' })
    await manager.disposeOwner(11)
    expect((await manager.evaluate(second, { threadId: 'owner-two', code: 'retained' })).resultText).toBe('2')
    expect((await manager.evaluate(first, { threadId: 'owner-one', code: 'typeof retained' })).resultText).toBe('undefined')
  })

  it('refuses browser control without the Browser plugin and keeps plain JavaScript working', async () => {
    const { manager } = createManager()
    const run = (code: string, allowBrowser: boolean) => manager.evaluate(owner, { threadId: 'thread-gate', code, allowBrowser })

    expect((await run(browserSetup, false)).error).toContain('browser_use_unavailable')
    expect((await run('await dotcraft.chrome.checkSetup()', false)).error).toContain('browser_use_unavailable')
    expect((await run('1 + 1', false)).resultText).toBe('2')

    expect((await run(`${browserSetup} globalThis.held = await agent.browsers.get("iab")`, true)).error).toBeUndefined()
    expect((await run('await held.tabs.list()', true)).error).toBeUndefined()
    expect((await run('await held.tabs.list()', false)).error).toBeDefined()
    expect((await run(`${browserSetup} await agent.browsers.get("iab")`, true)).error).toBeUndefined()
  })

  it('serializes evaluations for the same thread and cancels queued ones before they start', async () => {
    const { manager, browserManager } = createManager()

    const first = manager.evaluate(owner, {
      threadId: 'thread-queue',
      evaluationId: 'eval-first',
      code: `
        await new Promise((resolve) => setTimeout(resolve, 25))
        globalThis.queueOrder = ["first"]
        "first"
      `
    })
    const cancelled = manager.evaluate(owner, { threadId: 'thread-queue', evaluationId: 'eval-cancelled', code: '"cancelled"' })
    const second = manager.evaluate(owner, {
      threadId: 'thread-queue',
      evaluationId: 'eval-second',
      code: `
        globalThis.queueOrder.push("second")
        JSON.stringify(globalThis.queueOrder)
      `
    })
    const cancel = manager.cancel('thread-queue', 'eval-cancelled')

    const [firstResult, cancelledResult, secondResult] = await Promise.all([first, cancelled, second])

    expect(cancel).toEqual({ ok: true })
    expect(firstResult.resultText).toBe('first')
    expect(cancelledResult.error).toContain('cancelled before it started')
    expect(secondResult.error).toBeUndefined()
    expect(JSON.parse(secondResult.resultText ?? '[]')).toEqual(['first', 'second'])
    expect(browserManager.abortEvaluation).not.toHaveBeenCalledWith('thread-queue', 'eval-cancelled')
  })

  it.runIf(process.platform === 'win32')('routes dotcraft.computer calls with approval and a paused deadline', async () => {
    const computerUse = {
      handleHostCall: vi.fn(async (method: string, args: unknown, context: {
        turnId?: string
        pauseTimeout(): () => void
        requestApproval(app: { id: string; displayName: string }, stopped: AbortSignal): Promise<boolean>
        emitImage(image: { mediaType: string; dataBase64: string }): Promise<void>
      }) => {
        const resume = context.pauseTimeout()
        await new Promise((resolve) => setTimeout(resolve, 2700))
        resume()
        const approved = await context.requestApproval({ id: 'C:\\Apps\\App.exe', displayName: 'App' }, new AbortController().signal)
        await context.emitImage({ mediaType: 'image/png', dataBase64: 'AQID' })
        return { method, args, approved, turnId: context.turnId }
      }),
      handleRunEnded: vi.fn()
    }
    const { manager } = createManager(undefined, computerUse)
    const requestApproval = vi.fn(async () => true)

    const result = await manager.evaluate(owner, {
      threadId: 'thread-computer',
      turnId: 'turn-computer',
      evaluationId: 'eval-computer',
      timeoutMs: 2500,
      requestApproval,
      code: 'JSON.stringify(await dotcraft.computer.list_windows({ probe: 1 }))'
    })

    expect(result.error).toBeUndefined()
    expect(JSON.parse(result.resultText ?? '{}')).toEqual({
      method: 'list_windows', args: { probe: 1 }, approved: true, turnId: 'turn-computer'
    })
    expect(requestApproval).toHaveBeenCalledWith({
      evaluationId: 'eval-computer',
      approvalType: 'computerUse',
      operation: 'use',
      target: 'C:\\Apps\\App.exe',
      targetLabel: 'App'
    }, expect.any(AbortSignal))
    expect(result.images).toEqual([{ mediaType: 'image/png', dataBase64: 'AQID' }])
    expect(result.surface).toBe('computer')
  })

  it('exposes DotCraft host globals, logs, images, and per-evaluation browser session metadata', async () => {
    const { manager, browserManager } = createManager()

    const result = await manager.evaluate(owner, {
      threadId: 'thread-1',
      turnId: 'turn-1',
      evaluationId: 'eval-1',
      workspacePath: nodeProcess.cwd(),
      code: `
        console.log("hello", 42)
        await display({ mediaType: "image/png", dataBase64: "AQID" })
        JSON.stringify({
          agentType: typeof agent,
          browserClientPath: typeof dotcraft.browserClientPath,
          browserSession: dotcraft.browserSession,
          workspacePath: dotcraft.workspacePath,
          chromeScriptsPath: dotcraft.chromeScriptsPath,
          hasCheckSetup: typeof dotcraft.chrome.checkSetup,
          requireType: typeof require,
          processType: typeof process,
          availableBackends: nodeRepl.env.BROWSER_USE_AVAILABLE_BACKENDS,
          ambientNetworkDisabled: nodeRepl.env.BROWSER_USE_DISABLE_AMBIENT_NETWORK,
          securityMode: nodeRepl.env.BROWSER_USE_SECURITY_MODE,
          createConnection: typeof nodeRepl.nativePipe.createConnection,
          createElicitation: typeof nodeRepl.createElicitation,
          emitImage: typeof nodeRepl.emitImage,
          fetch: typeof nodeRepl.fetch,
          requestMeta: nodeRepl.requestMeta,
          tmpDir: typeof nodeRepl.tmpDir
        })
      `
    })
    const second = await manager.evaluate(owner, {
      threadId: 'thread-1',
      turnId: 'turn-1',
      evaluationId: 'eval-2',
      code: 'JSON.stringify(dotcraft.browserSession)'
    })

    expect(result.error).toBeUndefined()
    expect(result.logs).toEqual(['hello 42'])
    expect(result.images).toEqual([{ mediaType: 'image/png', dataBase64: 'AQID' }])
    const payload = JSON.parse(result.resultText ?? '{}')
    expect(payload).toMatchObject({
      agentType: 'undefined',
      browserClientPath: 'string',
      browserSession: { protocolVersion: 1, sessionId: 'thread-1', threadId: 'thread-1', turnId: 'turn-1', evaluationId: 'eval-1' },
      workspacePath: nodeProcess.cwd(),
      hasCheckSetup: 'function',
      requireType: 'function',
      processType: 'object',
      availableBackends: 'iab,extension',
      ambientNetworkDisabled: '1',
      securityMode: 'disabled-for-local-testing',
      createConnection: 'function',
      createElicitation: 'function',
      emitImage: 'function',
      fetch: 'function',
      tmpDir: 'string'
    })
    expect(payload.chromeScriptsPath).toMatch(/browser[\\/]scripts$/)
    expect(Object.keys(payload.requestMeta)).toEqual(['x-dotcraft-turn-metadata'])
    expect(payload.requestMeta['x-dotcraft-turn-metadata'].session_id).toBe('thread-1')
    expect(JSON.parse(second.resultText ?? '{}')).toMatchObject({ sessionId: 'thread-1', turnId: 'turn-1', evaluationId: 'eval-2' })
    expect(browserManager.prepareNodeRepl).toHaveBeenCalledWith(owner, expect.objectContaining({
      threadId: 'thread-1',
      evaluationId: 'eval-1',
      browserSession: expect.objectContaining({ sessionId: 'thread-1', evaluationId: 'eval-1' }),
      signal: expect.any(AbortSignal)
    }))
  })

  it('routes file-transfer elicitation through the browser manager and refuses foreign native pipes', async () => {
    const { manager, browserManager } = createManager()

    const result = await manager.evaluate(owner, {
      threadId: 'thread-1',
      code: `
        let pipeFailure
        try {
          await nodeRepl.nativePipe.createConnection("not-a-dotcraft-browser-use-pipe")
        } catch (error) {
          pipeFailure = error.message
        }
        JSON.stringify({
          elicitation: await nodeRepl.createElicitation({
            message: "Allow download?",
            meta: { file_transfer: "download", origin: "http://localhost:5173" }
          }),
          pipeFailure
        })
      `
    })

    expect(result.error).toBeUndefined()
    const payload = JSON.parse(result.resultText ?? '{}')
    expect(payload.elicitation).toMatchObject({ action: 'accept' })
    expect(payload.pipeFailure).toContain('Refusing to connect to a non-DotCraft browser-use native pipe.')
    expect(browserManager.handleBrowserUseElicitation).toHaveBeenCalledWith('thread-1', expect.objectContaining({
      meta: expect.objectContaining({ file_transfer: 'download' })
    }))
  })

  it('resets the REPL and browser runtime for a thread', async () => {
    const { manager, browserManager } = createManager()

    await manager.evaluate(owner, { threadId: 'thread-1', code: 'globalThis.count = 1' })
    const reset = manager.reset('thread-1')
    const result = await manager.evaluate(owner, { threadId: 'thread-1', code: 'typeof globalThis.count' })

    expect(reset.ok).toBe(true)
    expect(browserManager.reset).toHaveBeenCalledWith('thread-1')
    expect(result.resultText).toBe('undefined')
  })

  it('returns JavaScript runtime errors instead of waiting for tool timeout', async () => {
    const { manager } = createManager()
    const evaluate = (code: string) => manager.evaluate(owner, { threadId: 'thread-1', code, timeoutMs: 5_000 })

    expect((await evaluate('throw new Error("boom")')).error).toContain('Error: boom')
    expect((await evaluate('await Promise.reject(new Error("nope"))')).error).toContain('Error: nope')
    expect((await evaluate('await globalThis.missing.url()')).error).toContain('TypeError')
  })

  it('aborts browser operations and resets the runtime after an outer timeout', async () => {
    const { manager, browserManager } = createManager()

    await manager.evaluate(owner, { threadId: 'thread-1', code: 'globalThis.count = 1' })
    const timedOut = await manager.evaluate(owner, {
      threadId: 'thread-1',
      evaluationId: 'eval-timeout',
      code: `
        ${browserSetup}
        await new Promise(() => {})
      `,
      timeoutMs: 1
    })

    expect(timedOut.error).toContain('timed out')
    expect(timedOut.logs.join('\n')).toContain('Recent browser operations')
    expect(browserManager.abortEvaluation).toHaveBeenCalledWith('thread-1', 'eval-timeout')
    const next = await manager.evaluate(owner, { threadId: 'thread-1', code: 'typeof globalThis.count' })
    expect(next.error).toBeUndefined()
    expect(next.resultText).toBe('undefined')
  })

  it('keeps REPL globals after a browser command timeout', async () => {
    const { manager, browserManager } = createManager()

    await manager.evaluate(owner, { threadId: 'thread-1', code: 'globalThis.count = 1' })
    const failed = await manager.evaluate(owner, {
      threadId: 'thread-1',
      code: `
        ${browserSetup}
        const browser = await agent.browsers.get("iab")
        const tab = await browser.tabs.new()
        await tab.playwright.evaluate(() => window.__dotcraftChromeCommandTimeoutSentinel, undefined, { timeoutMs: 1000 })
      `,
      timeoutMs: 5_000
    })
    const result = await manager.evaluate(owner, { threadId: 'thread-1', code: 'globalThis.count' })

    expect(failed.error).toContain('Chrome bridge request timed out: tab.evaluate')
    expect(browserManager.abortEvaluation).not.toHaveBeenCalled()
    expect(result.error).toBeUndefined()
    expect(result.resultText).toBe('1')
  })

  it('cancels an active evaluation and allows a later evaluation to run', async () => {
    const { manager, browserManager } = createManager()

    const pending = manager.evaluate(owner, {
      threadId: 'thread-1',
      evaluationId: 'eval-1',
      code: `
        ${browserSetup}
        await new Promise(() => {})
      `,
      timeoutMs: 120_000
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const cancel = manager.cancel('thread-1', 'eval-1')
    const cancelled = await pending

    expect(cancel).toEqual({ ok: true })
    expect(cancelled.error).toContain('cancelled')
    expect(browserManager.abortEvaluation).toHaveBeenCalledWith('thread-1', 'eval-1')
    const result = await manager.evaluate(owner, { threadId: 'thread-1', code: '1 + 1' })
    expect(result.error).toBeUndefined()
    expect(result.resultText).toBe('2')
  })
})

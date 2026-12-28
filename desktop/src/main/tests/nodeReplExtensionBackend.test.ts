import { mkdirSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import nodeProcess from 'node:process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import { BrowserUseBackendFrameDecoder, encodeBrowserUseBackendFrame } from '../browserUseBackendServer'
import { NodeReplManager } from '../nodeReplManager'
import { createFakeBrowserManager } from './helpers/replBrowserFixture'
import { createReplWorkerFixture } from './helpers/replWorkerFixture'

const { mockedAppPath } = vi.hoisted(() => ({ mockedAppPath: process.cwd() }))

vi.mock('electron', () => ({
  app: { getAppPath: () => mockedAppPath },
  BrowserWindow: vi.fn()
}))

const workerFixture = createReplWorkerFixture({ passThroughBrowserEngine: true })
afterAll(() => workerFixture.dispose())

const FAMILY = 'chromium-test'

function extensionPipePath(): string {
  const name = `extension-test-${nodeProcess.pid}-${Math.random().toString(36).slice(2)}`
  if (nodeProcess.platform === 'win32') return `\\\\.\\pipe\\dotcraft-browser-use-${name}`
  const dir = join(tmpdir(), 'dotcraft-browser-use')
  mkdirSync(dir, { recursive: true })
  return join(dir, `${name}.sock`)
}

interface FakeExtension {
  server: Server
  sockets: Set<Socket>
  close(): Promise<void>
}

async function startFakeExtension(tabTitle: string, family = FAMILY): Promise<FakeExtension> {
  const path = extensionPipePath()
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    const decoder = new BrowserUseBackendFrameDecoder()
    socket.on('data', (chunk) => {
      for (const frame of decoder.push(chunk)) {
        const request = JSON.parse(frame) as { id: number; method: string }
        const result = request.method === 'getInfo'
          ? { id: family, type: 'extension', family, name: 'Test Browser', capabilities: { browser: [], tab: [] }, metadata: { extensionInstanceId: 'instance-1' } }
          : request.method === 'getTabs'
            ? [{ id: 7, tabId: 7, url: 'https://example.test/', title: tabTitle, loading: false, active: true }]
            : {}
        socket.write(encodeBrowserUseBackendFrame({ jsonrpc: '2.0', id: request.id, result }))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(path, resolve))
  return {
    server,
    sockets,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (nodeProcess.platform !== 'win32') rmSync(path, { force: true })
    }
  }
}

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

it('finds an extension backend connected after setup and again after it restarts', async () => {
  const browserManager = createFakeBrowserManager()
  const manager = new NodeReplManager(browserManager as never, workerFixture.fork)
  cleanups.push(() => browserManager.closeBackendForTests(), () => manager.disposeAll())
  const owner = { isDestroyed: () => false, webContents: { id: 1 } } as Electron.BrowserWindow
  const run = async (code: string) => {
    const result = await manager.evaluate(owner, { threadId: 'extension-thread', code })
    expect(result.error).toBeUndefined()
    return result.resultText ? JSON.parse(result.resultText) : undefined
  }

  await run(`
    const { setupBrowserRuntime } = await import(dotcraft.browserClientPath)
    const agent = await setupBrowserRuntime()
    JSON.stringify(null)
  `)
  const first = await startFakeExtension('First')
  cleanups.push(() => first.close())

  const found = await run(`
    const browser = await agent.browsers.get(${JSON.stringify(FAMILY)})
    JSON.stringify({
      id: browser.id,
      listed: (await agent.browsers.list()).find((entry) => entry.type === 'extension' && entry.family === ${JSON.stringify(FAMILY)}),
      titles: (await browser.tabs.list()).map((tab) => tab.title)
    })
  `)

  expect(found).toMatchObject({ id: FAMILY, listed: { id: FAMILY, type: 'extension', family: FAMILY }, titles: ['First'] })

  await first.close()
  const disconnected = await run(`
    let message = ''
    try { await browser.tabs.list() } catch (error) { message = error.message }
    JSON.stringify(message)
  `)
  const second = await startFakeExtension('Second')
  cleanups.push(() => second.close())
  const reconnected = await run(`
    const restarted = await agent.browsers.get(${JSON.stringify(FAMILY)})
    JSON.stringify((await restarted.tabs.list()).map((tab) => tab.title))
  `)

  expect(disconnected).toMatch(/^BridgeDisconnected:/)
  expect(reconnected).toEqual(['Second'])
})

it('lists extension backends that connect or disconnect after setup', async () => {
  const browserManager = createFakeBrowserManager()
  const manager = new NodeReplManager(browserManager as never, workerFixture.fork)
  cleanups.push(() => browserManager.closeBackendForTests(), () => manager.disposeAll())
  const owner = { isDestroyed: () => false, webContents: { id: 1 } } as Electron.BrowserWindow
  const run = async (code: string) => {
    const result = await manager.evaluate(owner, { threadId: 'list-thread', code })
    expect(result.error).toBeUndefined()
    return result.resultText ? JSON.parse(result.resultText) : undefined
  }
  const families = `JSON.stringify((await agent.browsers.list()).filter((entry) => entry.type === 'extension').map((entry) => entry.family))`

  await run(`
    const { setupBrowserRuntime } = await import(dotcraft.browserClientPath)
    const agent = await setupBrowserRuntime()
    JSON.stringify(null)
  `)
  const listFamily = 'list-test'
  const extension = await startFakeExtension('Listed tab', listFamily)
  cleanups.push(() => extension.close())
  const connected = await run(families)
  await run(`await agent.browsers.get(${JSON.stringify(listFamily)}); JSON.stringify(null)`)
  await extension.close()
  const disconnected = await run(`await new Promise((resolve) => setTimeout(resolve, 50)); ${families}`)

  expect(connected).toContain(listFamily)
  expect(disconnected).not.toContain(listFamily)
})

it('names a missing browser family in a BridgeDisconnected error', async () => {
  const { missingBrowserError } = await import('../../../resources/browser/scripts/browser-backends.mjs')
  const available = [{ id: 'iab' }, { id: 'edge' }]

  expect(missingBrowserError('chrome', available).message).toBe('BridgeDisconnected: Google Chrome is not available. Available browser ids: iab, edge.')
  expect(missingBrowserError('extension', available).message).toMatch(/^BridgeDisconnected: /)
  expect(missingBrowserError('other', available).message).toMatch(/^Browser not found: other\./)
})

it('selects a backend by family', async () => {
  const browserManager = createFakeBrowserManager()
  const manager = new NodeReplManager(browserManager as never, workerFixture.fork)
  cleanups.push(() => browserManager.closeBackendForTests(), () => manager.disposeAll())
  const owner = { isDestroyed: () => false, webContents: { id: 1 } } as Electron.BrowserWindow
  const selectedFamily = 'select-test'
  const extension = await startFakeExtension('Selected tab', selectedFamily)
  cleanups.push(() => extension.close())

  const result = await manager.evaluate(owner, {
    threadId: 'family-thread',
    code: `
      const { setupBrowserRuntime } = await import(dotcraft.browserClientPath)
      const agent = await setupBrowserRuntime()
      const browser = await agent.browsers.get(${JSON.stringify(selectedFamily)})
      JSON.stringify((await browser.tabs.list()).map((tab) => tab.title))
    `
  })

  expect(result.error).toBeUndefined()
  expect(JSON.parse(result.resultText!)).toEqual(['Selected tab'])
})

it('records browserBackend, browserFamily, and pageUrl for tab operations and omits pageUrl on errors', async () => {
  const browserManager = createFakeBrowserManager()
  const manager = new NodeReplManager(browserManager as never, workerFixture.fork)
  cleanups.push(() => browserManager.closeBackendForTests(), () => manager.disposeAll())
  const owner = { isDestroyed: () => false, webContents: { id: 1 } } as Electron.BrowserWindow
  const testFamily = 'edge-test'
  const ext = await startFakeExtension('Example Page', testFamily)
  cleanups.push(() => ext.close())

  const listed = await manager.evaluate(owner, {
    threadId: 'activity-thread',
    code: `
      const { setupBrowserRuntime } = await import(dotcraft.browserClientPath)
      const agent = await setupBrowserRuntime()
      const browser = await agent.browsers.get(${JSON.stringify(testFamily)})
      JSON.stringify((await browser.tabs.list()).map((tab) => tab.title))
    `
  })
  expect(listed.error).toBeUndefined()
  expect(listed.surface).toBe('browser')
  expect(listed.browserBackend).toBe('extension')
  expect(listed.browserFamily).toBe(testFamily)
  expect(listed.pageUrl).toBeUndefined()

  const visited = await manager.evaluate(owner, {
    threadId: 'activity-thread',
    code: `
      const browser = await agent.browsers.get(${JSON.stringify(testFamily)})
      const tab = await browser.tabs.selected()
      JSON.stringify(tab.info.url)
    `
  })
  expect(visited.error).toBeUndefined()
  expect(visited.surface).toBe('browser')
  expect(visited.browserBackend).toBe('extension')
  expect(visited.browserFamily).toBe(testFamily)
  expect(visited.pageUrl).toBe('https://example.test/')

  const failed = await manager.evaluate(owner, {
    threadId: 'activity-thread',
    code: `
      const browser = await agent.browsers.get(${JSON.stringify(testFamily)})
      await browser.tabs.selected()
      throw new Error('NavigationFailed: blocked')
    `
  })
  expect(failed.error).toContain('NavigationFailed')
  expect(failed.surface).toBe('browser')
  expect(failed.browserBackend).toBe('extension')
  expect(failed.browserFamily).toBe(testFamily)
  expect(failed.pageUrl).toBeUndefined()

  const iab = await manager.evaluate(owner, {
    threadId: 'activity-thread',
    code: `
      await agent.browser.tabs.list()
      JSON.stringify('ok')
    `
  })
  expect(iab.error).toBeUndefined()
  expect(iab.surface).toBe('browser')
  expect(iab.browserBackend).toBe('iab')
  expect(iab.browserFamily).toBeUndefined()
  expect(iab.pageUrl).toBeUndefined()
})

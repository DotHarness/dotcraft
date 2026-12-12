import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Frame = Record<string, any>

const { bridgePipePath, createNativeBridge, createBridgeServer, encodeFrame, FrameDecoder, startNativeHost, MAX_NATIVE_MESSAGE_BYTES } = await import(
  new URL('../../../resources/plugins/dotcraft-bundled/plugins/browser/scripts/native-host.mjs', import.meta.url).href
)

const servers: net.Server[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))))
})

function testPipePath(): string {
  const name = `dotcraft-native-host-test-${process.pid}-${Math.random().toString(36).slice(2)}`
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`)
}

async function startBridge() {
  const toExtension: Frame[] = []
  const extensionWaiters: Array<(message: Frame) => void> = []
  const bridge = createNativeBridge({
    sendNative: (message: Frame) => {
      toExtension.push(message)
      extensionWaiters.shift()?.(message)
    },
    openSettings: async () => undefined
  })
  const pipePath = testPipePath()
  const server = createBridgeServer(bridge, pipePath)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(pipePath, resolve))
  return {
    bridge,
    toExtension,
    nextExtensionMessage: () => new Promise<Frame>((resolve) => extensionWaiters.push(resolve)),
    async connect() {
      const registered = new Promise((resolve) => server.once('connection', resolve))
      const client = await connectClient(pipePath)
      await registered
      return client
    }
  }
}

async function connectClient(pipePath: string) {
  const socket = net.createConnection(pipePath)
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve)
    socket.once('error', reject)
  })
  const decoder = new FrameDecoder()
  const waiters: Array<(frame: Frame) => void> = []
  socket.on('data', (chunk) => {
    for (const frame of decoder.push(chunk)) waiters.shift()?.(JSON.parse(frame))
  })
  return {
    send: (frame: Frame | string) => socket.write(encodeFrame(frame)),
    next: () => new Promise<Frame>((resolve) => waiters.push(resolve)),
    close: () => new Promise<void>((resolve) => { socket.once('close', () => resolve()); socket.end() })
  }
}

describe('Browser extension native host bridge', () => {
  it('wraps frames per connection and routes extension frames back to the named connection', async () => {
    const host = await startBridge()
    const first = await host.connect()
    const second = await host.connect()

    const firstForward = host.nextExtensionMessage()
    first.send({ jsonrpc: '2.0', id: 1, method: 'getTabs', params: { session_id: 's1' } })
    const forwardedFirst = await firstForward
    const secondForward = host.nextExtensionMessage()
    second.send({ jsonrpc: '2.0', id: 1, method: 'getInfo' })
    const forwardedSecond = await secondForward

    expect(forwardedFirst).toEqual({
      connection: expect.any(Number),
      message: { jsonrpc: '2.0', id: 1, method: 'getTabs', params: { session_id: 's1' } }
    })
    expect(forwardedSecond.connection).not.toBe(forwardedFirst.connection)

    const secondReply = second.next()
    const firstEvent = first.next()
    host.bridge.handleExtensionMessage({ connection: forwardedSecond.connection, message: { jsonrpc: '2.0', id: 1, result: { type: 'extension' } } })
    host.bridge.handleExtensionMessage({
      connection: forwardedFirst.connection,
      message: { jsonrpc: '2.0', method: 'onCDPEvent', params: { source: { tabId: 3 }, method: 'Page.loadEventFired', params: {} } }
    })

    expect(await secondReply).toEqual({ jsonrpc: '2.0', id: 1, result: { type: 'extension' } })
    expect(await firstEvent).toMatchObject({ method: 'onCDPEvent', params: { source: { tabId: 3 } } })

    const closed = host.nextExtensionMessage()
    await first.close()
    expect(await closed).toEqual({ connection: forwardedFirst.connection, closed: true })
    await second.close()
  })

  it('answers oversized and malformed requests without forwarding them', async () => {
    const host = await startBridge()
    const client = await host.connect()

    const oversized = client.next()
    client.send({ jsonrpc: '2.0', id: 9, method: 'executeCdp', params: { blob: 'x'.repeat(MAX_NATIVE_MESSAGE_BYTES) } })
    expect(await oversized).toMatchObject({ jsonrpc: '2.0', id: 9, error: { code: -32602, message: expect.stringMatching(/^InvalidArgument:/) } })

    const malformed = client.next()
    client.send('{not json')
    expect(await malformed).toMatchObject({ id: null, error: { code: -32700 } })

    expect(host.toExtension).toEqual([])
    await client.close()
  })

  it('keeps its UNIX socket path within the 103-byte limit under a macOS temp directory', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const tmpdir = vi.spyOn(os, 'tmpdir').mockReturnValue('/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000gn/T')
    try {
      const socketPath = bridgePipePath(99999)
      expect(socketPath.endsWith('.sock')).toBe(true)
      expect(Buffer.byteLength(socketPath)).toBeLessThanOrEqual(103)
    } finally {
      tmpdir.mockRestore()
      Object.defineProperty(process, 'platform', platform)
    }
  })

  it('removes its pipe and exits when the native messaging port closes', async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const exit = vi.fn()
    const pipePath = testPipePath()
    const exited = new Promise<void>((resolve) => exit.mockImplementation(() => resolve()))
    const server = startNativeHost({ input, output, exit, pipePath })
    await new Promise<void>((resolve) => server.once('listening', resolve))
    const client = await connectClient(pipePath)

    input.end()
    await exited

    expect(exit).toHaveBeenCalledWith(0)
    await expect(connectClient(pipePath)).rejects.toThrow()
    await client.close().catch(() => {})
  })
})

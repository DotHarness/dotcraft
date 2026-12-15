import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { netFetchMock } = vi.hoisted(() => ({
  netFetchMock: vi.fn()
}))

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: vi.fn()
  },
  net: { fetch: netFetchMock }
}))

import {
  PLUGIN_FILE_SCHEME,
  buildPluginFileUrl,
  clearDesktopPluginModuleRoutes as clearRoutesForOwner,
  computeDesktopPluginRevision,
  handlePluginFileRequest as handleRequestForOwner,
  pluginUrlToRoute,
  installPluginFileProtocolHandlerForSession,
  registerDesktopPluginModuleRoute as registerRouteForOwner,
  removeDesktopPluginModuleRoute as removeRouteForOwner,
  type DesktopPluginModuleRequest, type DesktopPluginModuleRouteOptions
} from '../pluginFileProtocol'
import { registerWindowFileAccess } from '../windowFileAccess'

const OWNER = 1
let release: () => void
const clearDesktopPluginModuleRoutes = () => clearRoutesForOwner(OWNER)
const handlePluginFileRequest = (request: Request) => handleRequestForOwner(request, OWNER)
const registerDesktopPluginModuleRoute = (request: DesktopPluginModuleRequest, options: Omit<DesktopPluginModuleRouteOptions, 'ownerId'> = {}) =>
  registerRouteForOwner(request, { ...options, ownerId: OWNER })
const removeDesktopPluginModuleRoute = (pluginId: string, revision: string, sourceKey?: string) =>
  removeRouteForOwner(pluginId, revision, sourceKey, OWNER)

interface RevisionFixture {
  entry: string
  styles: string[]
  files: Array<{ path: string; content: string }>
  expectedRevision: string
}

const fixturePath = fileURLToPath(new URL('../../../../tests/fixtures/desktop-plugin-revision.json', import.meta.url))
const revisionFixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as RevisionFixture
const tempDirs: string[] = []

beforeEach(() => {
  release = registerWindowFileAccess(OWNER, { getWorkspaceRoot: () => '/workspace' })
  clearDesktopPluginModuleRoutes()
  netFetchMock.mockReset()
  netFetchMock.mockResolvedValue(new Response('export {}', {
    status: 200,
    headers: { 'X-Upstream': 'ok' }
  }))
})

afterEach(() => {
  clearDesktopPluginModuleRoutes()
  release()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function createPluginRoot(pluginId = 'fixture.desktop', version = '1.0.0'): string {
  const root = mkdtempSync(join(tmpdir(), 'desktop-plugin-protocol-'))
  tempDirs.push(root)
  writePluginRoot(root, pluginId, version)
  return root
}

function writePluginRoot(root: string, pluginId = 'fixture.desktop', version = '1.0.0'): void {
  for (const file of revisionFixture.files) {
    const output = join(root, 'desktop', 'dist', ...file.path.split('/'))
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, file.content, 'utf8')
  }
  const manifestPath = join(root, '.craft-plugin', 'plugin.json')
  mkdirSync(dirname(manifestPath), { recursive: true })
  writeFileSync(manifestPath, JSON.stringify({
    id: pluginId,
    version,
    desktop: { entry: revisionFixture.entry, styles: revisionFixture.styles }
  }), 'utf8')
}

describe('Desktop extension module protocol', () => {
  it('requires a route grant from the requesting session and preserves another window on close', async () => {
    const secondOwner = 2
    const releaseSecond = registerWindowFileAccess(secondOwner, { getWorkspaceRoot: () => '/other' })
    const handlers = new Map<number, (request: Request) => Promise<Response>>()
    for (const ownerId of [OWNER, secondOwner]) {
      const targetSession = { protocol: { handle: (_scheme: string, handler: (request: Request) => Promise<Response>) => handlers.set(ownerId, handler) } } as unknown as Electron.Session
      installPluginFileProtocolHandlerForSession(targetSession, ownerId)
    }
    try {
      const request = {
        pluginId: 'fixture.desktop', version: '1.0.0', revision: revisionFixture.expectedRevision, rootPath: createPluginRoot()
      }
      const route = await registerRouteForOwner(request, { ownerId: OWNER })
      const forged = Object.assign(new Request(route.entryUrl), { webContentsId: OWNER })
      expect((await handlers.get(secondOwner)!(forged)).status).toBe(403)
      expect((await handleRequestForOwner(forged)).status).toBe(403)
      await registerRouteForOwner(request, { ownerId: secondOwner })
      clearRoutesForOwner(OWNER)
      expect((await handlers.get(OWNER)!(new Request(route.entryUrl))).status).toBe(403)
      expect((await handlers.get(secondOwner)!(new Request(route.entryUrl))).status).toBe(200)
      releaseSecond()
      expect((await handlers.get(secondOwner)!(new Request(route.entryUrl))).status).toBe(403)
    } finally {
      clearRoutesForOwner(secondOwner)
      releaseSecond()
    }
  })

  it('matches the shared Core revision fixture including directory entries', async () => {
    const root = createPluginRoot()
    const revision = await computeDesktopPluginRevision(join(root, 'desktop', 'dist'), {
      entry: revisionFixture.entry,
      styles: revisionFixture.styles
    })
    expect(revision).toBe(revisionFixture.expectedRevision)
  })

  it('binds URLs to an exact plugin revision and only serves that generation', async () => {
    const root = createPluginRoot('Fixture.Desktop')
    const route = await registerDesktopPluginModuleRoute({
      pluginId: 'Fixture.Desktop',
      version: '1.0.0',
      revision: revisionFixture.expectedRevision,
      rootPath: root
    })

    expect(route.entryUrl).toBe(
      `${PLUGIN_FILE_SCHEME}://fixture.desktop/${revisionFixture.expectedRevision}/index.mjs`
    )
    expect(route.styleUrls).toEqual([
      `${PLUGIN_FILE_SCHEME}://fixture.desktop/${revisionFixture.expectedRevision}/styles/base.css`
    ])
    expect(pluginUrlToRoute(route.entryUrl)).toEqual({
      pluginId: 'fixture.desktop',
      revision: revisionFixture.expectedRevision,
      relativePath: 'index.mjs'
    })

    const response = await handlePluginFileRequest(new Request(route.entryUrl, {
      headers: { Origin: 'http://localhost:5173' }
    }))
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('text/javascript; charset=utf-8')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173')
    expect(netFetchMock).toHaveBeenCalledOnce()

    removeDesktopPluginModuleRoute('fixture.desktop', revisionFixture.expectedRevision)
    expect((await handlePluginFileRequest(new Request(route.entryUrl))).status).toBe(403)
  })

  it('keeps a local revision immutable after the live dist is replaced', async () => {
    const root = createPluginRoot()
    const liveDist = join(root, 'desktop', 'dist')
    const lazyRelativePath = 'chunks/lazy.mjs'
    const liveLazyPath = join(liveDist, ...lazyRelativePath.split('/'))
    mkdirSync(dirname(liveLazyPath), { recursive: true })
    writeFileSync(liveLazyPath, 'export const generation = "A"', 'utf8')
    const revision = await computeDesktopPluginRevision(liveDist, {
      entry: revisionFixture.entry,
      styles: revisionFixture.styles
    })
    const request = {
      pluginId: 'fixture.desktop',
      version: '1.0.0',
      revision,
      rootPath: root
    }
    await registerDesktopPluginModuleRoute(request)
    await registerDesktopPluginModuleRoute(request)

    rmSync(liveDist, { recursive: true, force: true })
    mkdirSync(liveDist, { recursive: true })
    writeFileSync(join(liveDist, 'index.mjs'), 'export const generation = "B"', 'utf8')
    expect(existsSync(liveLazyPath)).toBe(false)

    let servedPath = ''
    netFetchMock.mockImplementation(async (url: string) => {
      servedPath = fileURLToPath(url)
      return new Response(readFileSync(servedPath, 'utf8'))
    })
    const lazyUrl = buildPluginFileUrl('fixture.desktop', revision, lazyRelativePath)
    const response = await handlePluginFileRequest(new Request(lazyUrl))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('export const generation = "A"')
    expect(servedPath).not.toBe(liveLazyPath)
    expect(existsSync(servedPath)).toBe(true)
    const snapshotRoot = dirname(dirname(servedPath))

    removeDesktopPluginModuleRoute('fixture.desktop', revision)
    await vi.waitFor(() => expect(existsSync(snapshotRoot)).toBe(false), { interval: 1 })
    expect((await handlePluginFileRequest(new Request(lazyUrl))).status).toBe(403)
  })

  it('rejects a snapshot whose revision does not match local code', async () => {
    await expect(registerDesktopPluginModuleRoute({
      pluginId: 'fixture.desktop',
      version: '1.0.0',
      revision: '0'.repeat(64),
      rootPath: createPluginRoot()
    })).rejects.toThrow('revision does not match')
  })

  it('rejects invalid plugin ids before route lookup', async () => {
    const rootPath = createPluginRoot()
    for (const pluginId of ['.', '..', ':x']) {
      await expect(registerDesktopPluginModuleRoute({
        pluginId,
        version: '1.0.0',
        revision: revisionFixture.expectedRevision,
        rootPath
      })).rejects.toThrow('id is invalid')
    }
  })

  it('rejects links inside desktop/dist instead of serving their targets', async () => {
    const root = createPluginRoot()
    const outside = mkdtempSync(join(tmpdir(), 'desktop-plugin-outside-'))
    tempDirs.push(outside)
    writeFileSync(join(outside, 'outside.mjs'), 'export {}', 'utf8')
    symlinkSync(
      outside,
      join(root, 'desktop', 'dist', 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    await expect(registerDesktopPluginModuleRoute({
      pluginId: 'fixture.desktop',
      version: '1.0.0',
      revision: revisionFixture.expectedRevision,
      rootPath: root
    })).rejects.toThrow('filesystem links')
  })

  it('rejects manifest paths that traverse out of desktop/dist', async () => {
    const root = createPluginRoot()
    writeFileSync(join(root, '.craft-plugin', 'plugin.json'), JSON.stringify({
      id: 'fixture.desktop',
      version: '1.0.0',
      desktop: { entry: './desktop/dist/../outside.mjs', styles: [] }
    }), 'utf8')

    await expect(registerDesktopPluginModuleRoute({
      pluginId: 'fixture.desktop',
      version: '1.0.0',
      revision: revisionFixture.expectedRevision,
      rootPath: root
    })).rejects.toThrow('invalid segment')
  })

  it('rejects traversal paths before route lookup', () => {
    const url = buildPluginFileUrl('fixture.desktop', revisionFixture.expectedRevision, 'index.mjs')
    expect(url).not.toContain('desktop/dist')
    expect(() => pluginUrlToRoute(url.replace('/index.mjs', '/%2e%2e/index.mjs'))).toThrow()
  })

  it('serves local plugin routes when the foreground workspace root changes mid-operation until the window closes', async () => {
    const switchingOwner = 42
    let workspaceRead = 0
    const releaseSwitching = registerWindowFileAccess(switchingOwner, {
      getWorkspaceRoot: () => `/workspace-${workspaceRead++}`
    })
    try {
      const root = createPluginRoot()
      const route = await registerRouteForOwner({
        pluginId: 'fixture.desktop',
        version: '1.0.0',
        revision: revisionFixture.expectedRevision,
        rootPath: root
      }, { ownerId: switchingOwner })

      const response = await handleRequestForOwner(new Request(route.entryUrl), switchingOwner)
      expect(response.status).toBe(200)

      releaseSwitching()
      expect((await handleRequestForOwner(new Request(route.entryUrl), switchingOwner)).status).toBe(403)
    } finally {
      clearRoutesForOwner(switchingOwner)
      releaseSwitching()
    }
  })

  it('serves retry attempt URLs for entry modules and relative chunks and rejects malformed attempts', async () => {
    const sourceKey = 'b'.repeat(64)
    const rev = revisionFixture.expectedRevision
    const root = createPluginRoot()
    const route = await registerDesktopPluginModuleRoute({
      pluginId: 'fixture.desktop',
      version: '1.0.0',
      revision: rev,
      rootPath: root,
      sourceKey
    })
    const retryEntryUrl = route.entryUrl.replace(`/${rev}/`, `/attempt/1/${rev}/`)
    const retryChunkUrl = new URL('./styles/base.css', retryEntryUrl).toString()

    expect(pluginUrlToRoute(retryEntryUrl)).toEqual({
      pluginId: 'fixture.desktop',
      sourceKey,
      revision: rev,
      relativePath: 'index.mjs'
    })
    expect((await handlePluginFileRequest(new Request(retryEntryUrl))).status).toBe(200)
    expect((await handlePluginFileRequest(new Request(retryChunkUrl))).status).toBe(200)

    const bareRetryUrl = `${PLUGIN_FILE_SCHEME}://fixture.desktop/attempt/2/${rev}/index.mjs`
    expect(pluginUrlToRoute(bareRetryUrl)).toEqual({
      pluginId: 'fixture.desktop',
      revision: rev,
      relativePath: 'index.mjs'
    })

    expect(() => pluginUrlToRoute(retryEntryUrl.replace('/attempt/1/', '/attempt/0/'))).toThrow()
    expect(() => pluginUrlToRoute(retryEntryUrl.replace('/attempt/1/', '/attempt/abc/'))).toThrow()
    expect(() => pluginUrlToRoute(retryEntryUrl.replace('/attempt/1/', '/attempt/1/attempt/2/'))).toThrow()
  })
})

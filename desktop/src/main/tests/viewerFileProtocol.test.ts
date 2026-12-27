import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const {
  protocolHandleMock,
  protocolRegisterSchemesAsPrivilegedMock,
  netFetchMock
} = vi.hoisted(() => ({
  protocolHandleMock: vi.fn(),
  protocolRegisterSchemesAsPrivilegedMock: vi.fn(),
  netFetchMock: vi.fn()
}))

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: protocolRegisterSchemesAsPrivilegedMock,
    handle: protocolHandleMock
  },
  net: {
    fetch: netFetchMock
  }
}))
import {
  VIEWER_SCHEME,
  authorizeViewerFile,
  buildViewerUrl,
  bindViewerWindow,
  handleViewerFileRequest as handleViewerFileRequestForOwner,
  installViewerProtocolHandlerForSession,
  isPathInsideViewerRoots,
  resolveScopedViewerFileForAccess,
  resolveViewerFileForAccess,
  viewerRootsFor,
  viewerUrlToPath
} from '../viewerFileProtocol'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'
import { registerWindowFileAccess, revokeWindowFileAccess } from '../windowFileAccess'
import { resolveDefaultChatWorkspacePath } from '../defaultChatWorkspace'

const tempDirs: string[] = []
const OWNER = 1
let workspaceRoot = ''
let secondaryRoots: (root: string) => readonly string[] = () => []
let chatRoots: () => readonly string[] = () => []
let release: () => void
const setViewerWorkspaceRoot = (root: string) => { workspaceRoot = root }
const setViewerSecondaryRootsResolver = (resolver: typeof secondaryRoots) => { secondaryRoots = resolver }
const setLocalChatsFolderRootsResolver = (resolver: typeof chatRoots) => { chatRoots = resolver }
const handleViewerFileRequest = (request: Request) => handleViewerFileRequestForOwner(request, OWNER)

beforeEach(() => {
  workspaceRoot = ''
  secondaryRoots = () => []
  chatRoots = () => []
  release = registerWindowFileAccess(OWNER, {
    getWorkspaceRoot: () => workspaceRoot,
    getWorkspaceRoots: root => [root, ...secondaryRoots(root)],
    getChatFolderRoots: () => chatRoots()
  })
  netFetchMock.mockReset()
  netFetchMock.mockResolvedValue(new Response('ok', { status: 200 }))
})

afterEach(() => {
  release()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'viewer-file-protocol-'))
  tempDirs.push(dir)
  return dir
}

describe('viewer URLs', () => {
  it('builds path-like URLs that round-trip Windows and spaced paths', () => {
    const url = buildViewerUrl('C:\\workspace\\sample project\\file name.ts')
    expect(url).toBe(`${VIEWER_SCHEME}://workspace/C%3A/workspace/sample%20project/file%20name.ts`)
    expect(viewerUrlToPath(url)).toBe('C:/workspace/sample project/file name.ts')
  })

  it.each([
    `${VIEWER_SCHEME}://other/workspace/index.html`,
    `${VIEWER_SCHEME}:///E:/workspace/index.html`,
    'https://workspace/index.html'
  ])('rejects a viewer URL outside the fixed scheme and host: %s', (url) => {
    expect(() => viewerUrlToPath(url)).toThrow('Invalid viewer URL')
  })
})

describe('installViewerProtocolHandlerForSession', () => {
  it('registers the viewer protocol handler on custom sessions once', () => {
    const handle = vi.fn()
    const fakeSession = {
      protocol: { handle }
    } as unknown as Electron.Session

    installViewerProtocolHandlerForSession(fakeSession, OWNER)
    installViewerProtocolHandlerForSession(fakeSession, OWNER)

    expect(handle).toHaveBeenCalledTimes(1)
    expect(handle).toHaveBeenCalledWith(VIEWER_SCHEME, expect.any(Function))
  })
})

describe('handleViewerFileRequest external authorization', () => {
  it('serves workspace files and only explicitly authorized external files until the root changes', async () => {
    const root = createTempDir()
    const externalRoot = createTempDir()
    const inside = join(root, 'inside.png')
    const file = join(externalRoot, 'outside.png')
    const sibling = join(externalRoot, 'blocked.png')
    writeFileSync(inside, 'inside')
    writeFileSync(file, 'outside')
    writeFileSync(sibling, 'blocked')
    setViewerWorkspaceRoot(root)
    const status = async (path: string) => (await handleViewerFileRequest(new Request(buildViewerUrl(path)))).status

    expect(await status(inside)).toBe(200)
    expect(netFetchMock).toHaveBeenCalledWith(pathToFileURL(inside).toString())
    expect(await status(file)).toBe(403)

    const authorizedPath = await authorizeViewerFile(file, OWNER)
    expect(await status(file)).toBe(200)
    expect(netFetchMock).toHaveBeenLastCalledWith(pathToFileURL(authorizedPath).toString())
    expect(await status(sibling)).toBe(403)

    setViewerWorkspaceRoot(createTempDir())
    expect(await status(file)).toBe(403)
    expect(netFetchMock).toHaveBeenCalledTimes(2)
  })

  it('grants read-only sibling asset preview only when authorizing an external HTML page for preview', async () => {
    const root = createTempDir()
    const externalRoot = createTempDir()
    const html = join(externalRoot, 'report.html')
    const css = join(externalRoot, 'style.css')
    const parentSecret = join(createTempDir(), 'secret.txt')
    writeFileSync(html, '<html></html>')
    writeFileSync(css, 'body {}')
    writeFileSync(parentSecret, 'secret')
    setViewerWorkspaceRoot(root)
    const status = async (path: string) => (await handleViewerFileRequest(new Request(buildViewerUrl(path)))).status

    await authorizeViewerFile(html, OWNER)
    expect(await status(html)).toBe(200)
    expect(await status(css)).toBe(403)

    await authorizeViewerFile(html, OWNER, { grantPreviewDir: true })
    expect(await status(css)).toBe(200)
    expect(await status(parentSecret)).toBe(403)

    setViewerWorkspaceRoot(createTempDir())
    expect(await status(css)).toBe(403)
  })
})

describe('inline workspace images', () => {
  it('serves images from the reply workspace without using external file grants or sibling roots', async () => {
    const workspace = createTempDir()
    const sibling = createTempDir()
    const external = createTempDir()
    const image = join(workspace, 'shot.jpg')
    const text = join(workspace, 'not-an-image.txt')
    const siblingImage = join(sibling, 'other.jpg')
    const externalImage = join(external, 'granted.jpg')
    for (const file of [image, text, siblingImage, externalImage]) writeFileSync(file, 'bytes')
    setViewerWorkspaceRoot(workspace)
    setViewerSecondaryRootsResolver(() => [sibling])
    await authorizeViewerFile(externalImage, OWNER)

    const status = async (file: string) => (
      await handleViewerFileRequest(new Request(`${buildViewerUrl(file)}?workspaceImage=${encodeURIComponent(workspace)}`))
    ).status

    expect(await status(image)).toBe(200)
    expect(await status(text)).toBe(403)
    expect(await status(siblingImage)).toBe(403)
    expect(await status(externalImage)).toBe(403)
    expect(netFetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('side chat reply images', () => {
  function fixture() {
    const space = createTempDir()
    const project = createTempDir()
    const attached = createTempDir()
    const worktree = createTempDir()
    const source = { connectionKey: 'worker', connectionId: 'current' }
    const client = {
      connectionId: source.connectionId,
      isRemoteHost: false,
      hasWarmThread: (id: string) => id === 'worker-thread',
      sendRequest: vi.fn(async (_method: string, { threadId }: { threadId: string }) => {
        const header = { id: threadId, workspacePath: project, effectiveWorkspacePath: worktree }
        if (threadId === 'worker-thread') return { thread: { ...header, worktree: { path: worktree } } }
        if (threadId === 'fork') return { thread: {
          ...header, attachedToThreadId: 'parent', configuration: { executionWorkspaceOverride: worktree }
        } }
        throw new Error('Unknown thread')
      })
    }
    const entry = { projectId: 'worker-project', kind: 'local', workspacePath: project, connected: true, client }
    release()
    release = registerWindowFileAccess(OWNER, {
      getWorkspaceRoot: () => space,
      getWorkspaceRoots: root => root === project ? [project, attached] : [root],
      getReplyImageConnection: key => key === source.connectionKey ? entry as unknown as WorkspaceConnectionEntry : undefined
    })
    for (const root of [space, project, attached, worktree]) writeFileSync(join(root, 'shot.png'), 'image')
    const request = (file: string, overrides: Record<string, string> = {}) => {
      const params = new URLSearchParams({ workspaceImage: project, ...source, threadId: 'worker-thread', projectId: entry.projectId, ...overrides })
      if (overrides.threadId === 'fork') params.delete('projectId')
      return new Request(`${buildViewerUrl(file)}?${params}`)
    }
    const status = async (file: string, overrides?: Record<string, string>) => (await handleViewerFileRequest(request(file, overrides))).status
    return { space, project, attached, worktree, client, request, status }
  }

  it('serves the worker project, attached folder and actual checkout without granting general viewer access', async () => {
    const { space, project, attached, worktree, status } = fixture()
    for (const root of [project, attached, worktree]) {
      const image = join(root, 'shot.png')
      expect(await status(image)).toBe(200)
      expect((await handleViewerFileRequest(new Request(buildViewerUrl(image)))).status).toBe(403)
    }
    expect(await status(join(worktree, 'shot.png'), { threadId: 'fork' })).toBe(200)
    expect(await status(join(space, 'shot.png'))).toBe(403)
  })

  it('does not trust a claimed project or checkout, external grants, links, or a remote or stale connection', async () => {
    const { project, worktree, client, status } = fixture()
    const outside = createTempDir()
    const other = join(outside, 'other.png')
    writeFileSync(other, 'bytes')
    await authorizeViewerFile(other, OWNER)
    symlinkSync(outside, join(worktree, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    const text = join(project, 'not-an-image.txt')
    writeFileSync(text, 'text')
    expect(await status(other, { workspaceImage: outside })).toBe(403)
    expect(await status(other)).toBe(403)
    expect(await status(join(worktree, 'escape', 'other.png'))).toBe(403)
    expect(await status(text)).toBe(403)
    const image = join(project, 'shot.png')
    expect(await status(image, { projectId: 'another' })).toBe(403)
    expect(await status(image, { connectionId: 'stale' })).toBe(403)
    expect(await status(image, { threadId: 'unknown' })).toBe(403)
    client.isRemoteHost = true
    expect(await status(image)).toBe(403)
    expect(netFetchMock).not.toHaveBeenCalled()
  })

  it('does not share a worker image with a browser preview or a replaced connection', async () => {
    const { space, worktree, request, client, status } = fixture()
    const handle = vi.fn()
    installViewerProtocolHandlerForSession({ protocol: { handle } } as unknown as Electron.Session, OWNER, space)
    const image = join(worktree, 'shot.png')
    expect((await handle.mock.calls[0][1](request(image))).status).toBe(403)
    const read = client.sendRequest.getMockImplementation()!
    client.sendRequest.mockImplementationOnce(async (...args) => {
      const result = await read(...args)
      client.connectionId = 'reconnected'
      return result
    })
    expect(await status(image)).toBe(403)
    expect(netFetchMock).not.toHaveBeenCalled()
  })
})

describe('handleViewerFileRequest chat folders', () => {
  afterEach(() => setLocalChatsFolderRootsResolver(() => []))

  function chatFolderFixture(): { chatsRoot: string; inChat: string; inRoot: string } {
    const chatsRoot = createTempDir()
    const chatFolder = join(chatsRoot, '2026-10-11', 'plan-a-trip')
    mkdirSync(join(chatFolder, 'outputs'), { recursive: true })
    const inChat = join(chatFolder, 'outputs', 'report.png')
    const inRoot = join(chatsRoot, 'loose.png')
    writeFileSync(inChat, 'report')
    writeFileSync(inRoot, 'loose')
    setViewerWorkspaceRoot(resolveDefaultChatWorkspacePath())
    return { chatsRoot, inChat, inRoot }
  }

  it('serves a chat folder under the Chats folder root while Chats is the local foreground', async () => {
    const { chatsRoot, inChat, inRoot } = chatFolderFixture()
    setLocalChatsFolderRootsResolver(() => [chatsRoot])

    expect((await handleViewerFileRequest(new Request(buildViewerUrl(inChat)))).status).toBe(200)
    expect((await handleViewerFileRequest(new Request(buildViewerUrl(inRoot)))).status).toBe(403)
  })

  it('keeps chat folders closed when Chats is not the local foreground', async () => {
    const { chatsRoot, inChat } = chatFolderFixture()
    setLocalChatsFolderRootsResolver(() => [])
    expect((await handleViewerFileRequest(new Request(buildViewerUrl(inChat)))).status).toBe(403)

    setLocalChatsFolderRootsResolver(() => [chatsRoot])
    setViewerWorkspaceRoot(createTempDir())
    expect((await handleViewerFileRequest(new Request(buildViewerUrl(inChat)))).status).toBe(403)
  })
})

describe('resolveViewerFileForAccess', () => {
  it('treats files in attached Project folders as inside the workspace', async () => {
    const root = createTempDir()
    const secondary = createTempDir()
    const unrelated = createTempDir()
    const inSecondary = join(secondary, 'shared.png')
    const outside = join(unrelated, 'other.png')
    writeFileSync(inSecondary, 'shared')
    writeFileSync(outside, 'other')
    setViewerSecondaryRootsResolver((primary) => (primary === root ? [secondary] : []))
    try {
      setViewerWorkspaceRoot(root)
      expect(viewerRootsFor(root, undefined, OWNER)).toHaveLength(2)
      await expect(isPathInsideViewerRoots(inSecondary, root, OWNER)).resolves.toBe(true)
      await expect(resolveViewerFileForAccess(inSecondary, root, OWNER)).resolves.toBe(realpathSync.native(inSecondary))
      await expect(resolveViewerFileForAccess(outside, root, OWNER)).rejects.toThrow('denied')
      expect((await handleViewerFileRequest(new Request(buildViewerUrl(inSecondary)))).status).toBe(200)
      expect((await handleViewerFileRequest(new Request(buildViewerUrl(outside)))).status).toBe(403)
    } finally {
      setViewerSecondaryRootsResolver(() => [])
    }
  })
})

describe('window-scoped protocol authorization', () => {
  function windowFixture(ownerId: number, root: string, secondary: string[] = [], chats: string[] = []) {
    const handlers = new Map<string, (request: Request) => Promise<Response>>()
    const targetSession = {
      protocol: { handle: (scheme: string, handler: (request: Request) => Promise<Response>) => handlers.set(scheme, handler) }
    } as unknown as Electron.Session
    const win = { webContents: { id: ownerId, session: targetSession } } as Electron.BrowserWindow
    const dispose = bindViewerWindow(win, {
      getWorkspaceRoot: () => root,
      getWorkspaceRoots: () => [root, ...secondary],
      getChatFolderRoots: () => chats
    })
    return { targetSession, dispose, request: (request: Request) => handlers.get(VIEWER_SCHEME)!(request) }
  }

  it('uses the bound session rather than URL, headers or a claimed webContents id', async () => {
    const firstRoot = createTempDir()
    const secondRoot = createTempDir()
    const firstFile = join(firstRoot, 'one.txt')
    const secondFile = join(secondRoot, 'two.txt')
    writeFileSync(firstFile, 'first')
    writeFileSync(secondFile, 'second')
    const first = windowFixture(11, firstRoot)
    const second = windowFixture(12, secondRoot)
    try {
      expect((await first.request(new Request(buildViewerUrl(firstFile)))).status).toBe(200)
      const forged = Object.assign(new Request(buildViewerUrl(secondFile), {
        headers: { Origin: 'file://', Referer: buildViewerUrl(secondFile) }
      }), { webContentsId: 12 })
      expect((await first.request(forged)).status).toBe(403)
      expect((await handleViewerFileRequestForOwner(forged)).status).toBe(403)
      expect((await second.request(new Request(buildViewerUrl(secondFile)))).status).toBe(200)
      first.dispose()
      expect((await first.request(new Request(buildViewerUrl(firstFile)))).status).toBe(403)
      expect((await second.request(new Request(buildViewerUrl(secondFile)))).status).toBe(200)
    } finally {
      first.dispose()
      second.dispose()
    }
  })

  it('keeps attached folders and explicit file grants within their window', async () => {
    const root = createTempDir()
    const attached = createTempDir()
    const outside = createTempDir()
    const attachedFile = join(attached, 'attached.txt')
    const outsideFile = join(outside, 'granted.txt')
    writeFileSync(attachedFile, 'attached')
    writeFileSync(outsideFile, 'outside')
    const first = windowFixture(11, root, [attached])
    const second = windowFixture(12, root)
    try {
      await authorizeViewerFile(outsideFile, 11)
      for (const file of [attachedFile, outsideFile]) {
        expect((await first.request(new Request(buildViewerUrl(file)))).status).toBe(200)
        expect((await second.request(new Request(buildViewerUrl(file)))).status).toBe(403)
      }
      expect(() => installViewerProtocolHandlerForSession(first.targetSession, 12)).toThrow('cannot be shared')
      revokeWindowFileAccess(11)
      expect((await first.request(new Request(buildViewerUrl(outsideFile)))).status).toBe(403)
    } finally {
      first.dispose()
      second.dispose()
    }
  })

  it('refreshes full content roots for existing foreground and scoped contexts without authorizing the state anchor', async () => {
    const anchor = createTempDir()
    const previousSecondary = createTempDir()
    const primary = createTempDir()
    const secondary = createTempDir()
    const files = [anchor, previousSecondary, primary, secondary].map(root => join(root, 'content.txt'))
    for (const file of files) writeFileSync(file, 'content')
    let roots = [anchor, previousSecondary]
    const handlers = new Map<string, (request: Request) => Promise<Response>>()
    const targetSession = {
      protocol: { handle: (scheme: string, handler: (request: Request) => Promise<Response>) => handlers.set(scheme, handler) }
    } as unknown as Electron.Session
    const dispose = registerWindowFileAccess(11, {
      getWorkspaceRoot: () => anchor,
      getWorkspaceRoots: identity => identity === anchor ? roots : [identity]
    })
    installViewerProtocolHandlerForSession(targetSession, 11, anchor)
    const status = async (file: string, scoped: boolean) => {
      const request = new Request(buildViewerUrl(file))
      return (await (scoped ? handlers.get(VIEWER_SCHEME)!(request) : handleViewerFileRequestForOwner(request, 11))).status
    }
    try {
      for (const file of files.slice(0, 2)) {
        expect(await status(file, false)).toBe(200)
        expect(await status(file, true)).toBe(200)
      }
      roots = [primary, secondary]
      for (const file of files.slice(0, 2)) {
        expect(await status(file, false)).toBe(403)
        expect(await status(file, true)).toBe(403)
        await expect(resolveScopedViewerFileForAccess(file, anchor, 11)).rejects.toThrow('denied')
      }
      for (const file of files.slice(2)) {
        expect(await status(file, false)).toBe(200)
        expect(await status(file, true)).toBe(200)
        await expect(resolveScopedViewerFileForAccess(file, anchor, 11)).resolves.toBe(realpathSync.native(file))
      }
    } finally {
      dispose()
    }
  })

  it('does not restore a pending file grant after a workspace transition', async () => {
    const root = createTempDir()
    const file = join(createTempDir(), 'pending.txt')
    writeFileSync(file, 'outside')
    const first = windowFixture(11, root)
    try {
      const pending = authorizeViewerFile(file, 11)
      revokeWindowFileAccess(11)
      await expect(pending).rejects.toThrow('workspace changed')
      expect((await first.request(new Request(buildViewerUrl(file)))).status).toBe(403)
    } finally { first.dispose() }
  })

  it('does not grant one window another window\'s Chats folders', async () => {
    const chatsRoot = createTempDir()
    const chat = join(chatsRoot, '2026-10-11', 'plan-a-trip')
    mkdirSync(chat, { recursive: true })
    const file = join(chat, 'report.txt')
    writeFileSync(file, 'chat')
    const first = windowFixture(11, resolveDefaultChatWorkspacePath(), [], [chatsRoot])
    const second = windowFixture(12, resolveDefaultChatWorkspacePath())
    try {
      expect((await first.request(new Request(buildViewerUrl(file)))).status).toBe(200)
      expect((await second.request(new Request(buildViewerUrl(file)))).status).toBe(403)
    } finally {
      first.dispose()
      second.dispose()
    }
  })
})

describe('handleViewerFileRequest byte ranges', () => {
  function videoFixture(): string {
    const root = createTempDir()
    const file = join(root, 'clip.mp4')
    writeFileSync(file, '0123456789')
    setViewerWorkspaceRoot(root)
    return file
  }

  const request = (file: string, range: string) =>
    handleViewerFileRequest(new Request(buildViewerUrl(file), { headers: { Range: range } }))

  it.each([
    ['bytes=2-5', '2345', 'bytes 2-5/10'],
    ['bytes=7-', '789', 'bytes 7-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'],
    ['bytes=8-99', '89', 'bytes 8-9/10']
  ])('answers %s with partial content', async (range, body, contentRange) => {
    const response = await request(videoFixture(), range)
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe(contentRange)
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(await response.text()).toBe(body)
    expect(netFetchMock).not.toHaveBeenCalled()
  })

  it('rejects ranges past the end and serves the whole file for unsupported range forms', async () => {
    const file = videoFixture()
    const past = await request(file, 'bytes=10-')
    expect(past.status).toBe(416)
    expect(past.headers.get('content-range')).toBe('bytes */10')
    expect((await request(file, 'bytes=0-1,4-5')).status).toBe(200)
    expect(netFetchMock).toHaveBeenCalledWith(pathToFileURL(file).toString())
  })

  it('keeps the access boundary for range requests', async () => {
    const file = videoFixture()
    const outside = join(createTempDir(), 'other.mp4')
    writeFileSync(outside, '0123456789')
    expect((await request(outside, 'bytes=0-3')).status).toBe(403)
    setViewerWorkspaceRoot('')
    expect((await request(file, 'bytes=0-3')).status).toBe(403)
  })
})

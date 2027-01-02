import type { ClientRequestMethods, ThreadAttachment } from '@dotcraft/sdk/contracts'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgePullKey, parseForgeRefUrl, type ForgePullSummary, type ForgeRefTarget } from '../../shared/forgeReferences'
import { forgeReferences } from '../forgeReferences'
import { discoverThreadPulls } from '../threadPulls/discovery'
import { ThreadPullRemovals } from '../threadPulls/removals'
import { threadRepositories, type PullThread, type PullWorkspace } from '../threadPulls/repositories'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { observeAppServerRequestCompletion } from '../windows/windowProjects'
import { observeLinkedChatNotification } from '../windows/windowThreadProjects'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'

vi.mock('electron', () => ({ app: { getPath: () => '', getLocale: () => 'en-US' }, net: { fetch: vi.fn() } }))

const api = 'https://github.com/example/api/pull/84'
const app = 'https://github.com/example/app/pull/84'
const other = 'https://git.example.com/group/other/-/merge_requests/23'
const summary = (target: ForgeRefTarget) => ({ ...target, state: 'open', title: target.path } as ForgePullSummary)

function attachment(url: string): ThreadAttachment {
  const { host, path, number } = parseForgeRefUrl(url)!
  const split = path.lastIndexOf('/')
  const identityKey = JSON.stringify([host, path.slice(0, split), path.slice(split + 1), number])
  return { id: identityKey, attachmentType: 'pull_request', identityKey, payload: { url }, createdAt: 1_800_000_000 }
}

function clientFor(thread: PullThread, list: (cursor: string | null) => ClientRequestMethods['thread/attachment/list']['result']) {
  const sendRequest = vi.fn(async (method: string, params: { cursor: string | null }) => {
    if (method === 'thread/read') return { thread }
    if (method === 'thread/attachment/list') return list(params.cursor)
    throw new Error(method)
  })
  return { client: { sendRequest: sendRequest as never }, sendRequest }
}

describe('chat pull requests', () => {
  let root: string
  let removals: ThreadPullRemovals

  const checkoutsChanged = vi.fn()
  const openRemovals = () => new ThreadPullRemovals(join(root, 'removed.json'), vi.fn(), checkoutsChanged)

  function activity(workspace: PullWorkspace, thread: PullThread = {}) {
    const entry = {
      kind: workspace.remote ? 'remote' : 'local', workspacePath: workspace.workspacePath, threads: [{ id: 'chat', ...thread }]
    } as WorkspaceConnectionEntry
    const ctx = {
      app: { removedPulls: removals },
      settings: { localProjectDetails: { [normalizeWorkspaceProjectKey(workspace.workspacePath)]: workspace } },
      findWorkspaceConnectionByClient: () => entry
    } as unknown as DesktopWindowRuntime
    return {
      completed: (item: unknown) => observeLinkedChatNotification(ctx, entry, 'item/completed', { threadId: 'chat', item }),
      loaded: (method: string, result: unknown) =>
        observeAppServerRequestCompletion(ctx, entry.client, method, { threadId: 'chat' }, result)
    }
  }

  function repository(name: string, origin: string): string {
    const dir = join(root, name)
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args])
    mkdirSync(dir)
    git('init', '-q', '-b', 'feature')
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'start')
    git('remote', 'add', 'origin', origin)
    return dir
  }

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'desktop-pulls-')))
    checkoutsChanged.mockClear()
    removals = openRemovals()
    vi.spyOn(forgeReferences, 'getReferenceSummary').mockImplementation(async target =>
      ({ status: 'ready', ref: summary(target as ForgeRefTarget) }))
    vi.spyOn(forgeReferences, 'repoBranchPullRequest').mockImplementation(async repo =>
      ({ status: 'ready', ref: summary({ ...repo, kind: 'pull', number: repo.provider === 'github' ? 84 : 23 }) }))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  it('pages through only attachments and combines scoped pulls with observed branches after a restart', async () => {
    const parent = repository('api', 'git@github.com:example/api.git')
    const attached = repository('api/app', 'https://github.com/example/app.git')
    const workspace = { workspacePath: root, secondaryFolders: [
      parent, attached, repository('other', 'git@git.example.com:group/other.git')
    ] }
    const { completed } = activity(workspace)
    completed({ type: 'toolCall', payload: { toolName: 'Exec', arguments: { workingDir: 'api/app/src' } } })
    completed({ type: 'toolResult', payload: {
      success: false, structuredContent: { kind: 'fileChange', changes: [{ path: 'other/file.ts' }] }
    } })
    removals = openRemovals()
    const { client, sendRequest } = clientFor({}, cursor => cursor === null
      ? { data: [{ ...attachment(other), attachmentType: 'note' }, attachment(app)], nextCursor: 'opaque' }
      : { data: [attachment(api), attachment('https://github.com/outside/app/pull/84')], nextCursor: null })
    const pulls = await discoverThreadPulls(client, 'chat', workspace, [], removals)
    expect(pulls.map(row => row.path).sort()).toEqual(['example/api', 'example/app'])
    expect(forgeReferences.repoBranchPullRequest).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: 'example/app' }), 'feature'
    )
    expect(forgeReferences.getReferenceSummary).toHaveBeenCalledExactlyOnceWith(parseForgeRefUrl(api))
    expect(sendRequest.mock.calls).toStrictEqual([
      ['thread/read', { threadId: 'chat' }],
      ['thread/attachment/list', { threadId: 'chat', cursor: null, limit: 100 }],
      ['thread/attachment/list', { threadId: 'chat', cursor: 'opaque', limit: 100 }]
    ])
  })

  it('restores a removal only for a newer explicit user message, not attachment creation or replay', async () => {
    const thread = { gitInfo: { originUrl: 'git@github.com:example/api.git' } }
    const workspace = { workspacePath: 'remote:project', remote: true }
    const pull = parseForgeRefUrl(api)!
    const { client } = clientFor(thread, () => ({ data: [{ ...attachment(api), createdAt: 4_102_444_800 }], nextCursor: null }))
    removals.remove('chat', pull)
    removals = openRemovals()
    await discoverThreadPulls(client, 'chat', workspace, [], removals)
    const { completed, loaded } = activity(workspace, thread)
    const link = { type: 'userMessage', createdAt: '2999-01-01T00:00:00Z', payload: { text: '[PR](' + api + ')' } }
    loaded('thread/turns/list', { data: [{ items: [{ ...link, createdAt: '2020-01-01T00:00:00Z' }] }] })
    completed({ ...link, type: 'agentMessage' })
    completed({ ...link, payload: { text: api, triggerKind: 'kickoff' } })
    expect(removals.view()).toEqual({ chat: [forgePullKey(pull)] })
    completed(link)
    expect(openRemovals().view()).toEqual({})
    removals.remove('chat', pull)
    loaded('thread/items/list', { data: [{ item: { ...link, createdAt: '2999-02-01T00:00:00Z' } }] })
    expect(openRemovals().view()).toEqual({})
  })

  it('uses remote origin and worktree branch without sending paths or requesting history', async () => {
    const thread = {
      gitInfo: { originUrl: 'git@git.example.com:group/other.git', branch: 'main' },
      worktree: { path: join(root, 'checkout'), branchName: 'change' }
    }
    const { client, sendRequest } = clientFor(thread, () => ({
      data: [attachment(other.replace('/23', '/24')), attachment(api)], nextCursor: null
    }))
    const remote = { workspacePath: 'remote:device:project', remote: true }
    const pulls = await discoverThreadPulls(client, 'chat', remote, [], removals)
    expect(pulls.map(row => row.number).sort()).toEqual([23, 24])
    expect(forgeReferences.repoBranchPullRequest).toHaveBeenCalledWith(expect.objectContaining({ path: 'group/other' }), 'change')
    expect(sendRequest.mock.calls).toStrictEqual([
      ['thread/read', { threadId: 'chat' }],
      ['thread/attachment/list', { threadId: 'chat', cursor: null, limit: 100 }]
    ])
  })

  it('keeps the primary branch and Auto-fix watch when the query fails, without falling back to history', async () => {
    let connected = false
    const { client, sendRequest } = clientFor({}, () => {
      if (!connected) throw new Error('lookup failed')
      return { data: [attachment('https://github.com/example/api/pull/85')], nextCursor: null }
    })
    const local = { workspacePath: repository('api', 'git@github.com:example/api.git') }
    const read = () => discoverThreadPulls(client, 'chat', local, [parseForgeRefUrl(other)!], removals)
    expect((await read()).map(row => row.path).sort()).toEqual(['example/api', 'group/other'])
    connected = true
    expect((await read()).map(row => row.number).sort()).toEqual([23, 84, 85])
    const requests = [
      ['thread/read', { threadId: 'chat' }],
      ['thread/attachment/list', { threadId: 'chat', cursor: null, limit: 100 }]
    ]
    expect(sendRequest.mock.calls).toStrictEqual([...requests, ...requests])
  })

  it('keeps the checkout inside an attached subdirectory', async () => {
    const folder = join(repository('api', 'git@github.com:example/api.git'), 'sub')
    mkdirSync(folder)
    expect(await threadRepositories({}, { workspacePath: folder })).toMatchObject([{ checkoutPath: folder }])
  })

  it('matches a lone attached checkout under a non-repository and keeps its watch after detaching', async () => {
    const attached = join(repository('other', 'git@git.example.com:group/other.git'), 'src')
    mkdirSync(attached)
    const local = { workspacePath: root, secondaryFolders: [attached] }
    const { client, sendRequest } = clientFor({}, () => ({ data: [], nextCursor: null }))
    expect(await discoverThreadPulls(client, 'chat', local, [], removals)).toEqual([])
    activity(local).loaded('thread/items/read', { data: [{ item: {
      type: 'toolResult', payload: { success: true, structuredContent: {
        kind: 'fileChange', changes: [{ path: join(attached, 'private.ts') }, { path: 'other/readme.md' }]
      } }
    } }] })
    expect(await discoverThreadPulls(client, 'chat', local, [], openRemovals())).toMatchObject([{ path: 'group/other', number: 23 }])
    expect(checkoutsChanged).toHaveBeenCalledExactlyOnceWith('chat')
    const saved = readFileSync(join(root, 'removed.json'), 'utf8')
    expect(saved).not.toContain('private.ts')
    expect(saved).not.toContain('readme.md')
    local.secondaryFolders = []
    expect(await discoverThreadPulls(client, 'chat', local, [parseForgeRefUrl(other)!], removals)).toMatchObject([
      { path: 'group/other', number: 23 }
    ])
    expect(sendRequest).toHaveBeenLastCalledWith('thread/attachment/list', { threadId: 'chat', cursor: null, limit: 100 })
  })

  it('replaces only the worktree source and notices changed origins before delivery', async () => {
    const source = repository('api', 'git@github.com:example/api.git')
    const attached = repository('app', 'https://github.com/example/app.git')
    const worktree = repository('api/worktree', 'git@github.com:example/api.git')
    const thread = { worktree: { path: worktree, sourceWorkspacePath: source }, cwd: source }
    const workspace = { workspacePath: source, secondaryFolders: [attached, attached] }
    const { client } = clientFor(thread, () => ({ data: [], nextCursor: null }))
    expect(await discoverThreadPulls(client, 'chat', workspace, [], removals)).toMatchObject([{ path: 'example/api' }])
    activity(workspace).loaded('thread/resume', {
      thread: { ...thread, id: 'chat' },
      initialTurnsPage: { data: [{ items: [{ type: 'commandExecution', payload: { workingDirectory: '../../app' } }] }] }
    })
    const pulls = await discoverThreadPulls(client, 'chat', workspace, [], removals)
    expect(pulls.map(row => row.path).sort()).toEqual(['example/api', 'example/app'])
    execFileSync('git', ['-C', attached, 'remote', 'set-url', 'origin', 'git@github.com:example/changed.git'])
    expect((await threadRepositories(thread, workspace))[1].repo.path).toBe('example/changed')
  })
})

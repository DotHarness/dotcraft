import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgePullKey, parseForgeRefUrl, type ForgePullSummary, type ForgeRefTarget } from '../../shared/forgeReferences'
import { forgeReferences } from '../forgeReferences'
import { discoverThreadPulls } from '../threadPulls/discovery'
import { ThreadPullRemovals } from '../threadPulls/removals'
import { threadRepositories } from '../threadPulls/repositories'
import type { PullTurn } from '../threadPulls/associations'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

const api = 'https://github.com/example/api/pull/84'
const app = 'https://github.com/example/app/pull/84'
const other = 'https://git.example.com/group/other/-/merge_requests/23'
const summary = (target: ForgeRefTarget) => ({ ...target, state: 'open', title: target.path } as ForgePullSummary)

function clientFor(turns: PullTurn[]) {
  const state = { turns, lastActiveAt: 'initial' }
  const sendRequest = vi.fn(async (method: string, params: { cursor?: string }) => {
    if (method === 'thread/read') return { thread: { lastActiveAt: state.lastActiveAt } }
    if (method !== 'thread/turns/list') throw new Error(method)
    const index = Number(params.cursor ?? 0)
    return { data: state.turns.slice(index, index + 1), nextCursor: index + 1 < state.turns.length ? String(index + 1) : null }
  })
  return { state, client: { sendRequest: sendRequest as never }, sendRequest }
}

function turn(id: string, text: string): PullTurn {
  return { id, status: 'completed', items: [{ type: 'userMessage', payload: { text } }] }
}

describe('chat pull requests', () => {
  let root: string
  let workspace: { workspacePath: string; secondaryFolders: string[] }
  let removals: ThreadPullRemovals

  const openRemovals = () => new ThreadPullRemovals(join(root, 'removed.json'), vi.fn())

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
    workspace = { workspacePath: root, secondaryFolders: [
      repository('api', 'git@github.com:example/api.git'),
      repository('app', 'https://github.com/example/app.git'),
      repository('other', 'git@git.example.com:group/other.git')
    ] }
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

  it('finds explicit and created requests across pages, ignoring unrelated links and deduplicating by repository', async () => {
    const { client, state, sendRequest } = clientFor([
      { id: 'two', status: 'completed', items: [
        { type: 'toolCall', payload: { toolName: 'Exec', callId: 'create', arguments: {
          command: 'gh pr create --draft', workingDir: workspace.secondaryFolders[1]
        } } },
        { type: 'toolResult', payload: { callId: 'create', success: true, structuredContent: { output: app, exitCode: 0 } } },
        { type: 'toolResult', payload: { callId: 'list', result: other } },
        { type: 'agentMessage', payload: { phase: 'final_answer', text: '[PR](' + api + ')' } }
      ] },
      turn('one', api + ' https://github.com/outside/app/pull/84')
    ])
    const read = () => discoverThreadPulls(client, 'chat', workspace, [], removals)
    expect((await read()).map(row => row.path).sort()).toEqual(['example/api', 'example/app'])
    expect(forgeReferences.repoBranchPullRequest).toHaveBeenCalledTimes(1)
    expect(forgeReferences.getReferenceSummary).toHaveBeenCalledTimes(1)
    vi.mocked(forgeReferences.repoBranchPullRequest).mockResolvedValue({ status: 'none' })
    expect(await read()).toHaveLength(2)
    expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/turns/list')).toHaveLength(2)
    state.turns = [turn('one', api)]
    state.lastActiveAt = 'rolled-back'
    expect((await read()).map(row => row.path)).toEqual(['example/api'])
    expect(await discoverThreadPulls(clientFor([]).client, 'different', workspace, [], removals)).toEqual([])
  })

  it('keeps a removal across restarts until the person links the request again', async () => {
    const linked = (id: string, createdAt: string): PullTurn => {
      const { items, ...rest } = turn(id, api)
      return { ...rest, items: items!.map(item => ({ ...item, createdAt })) }
    }
    const pull = parseForgeRefUrl(api)!
    const { client, state } = clientFor([linked('one', '2020-01-01T00:00:00Z')])
    removals.remove('chat', pull)
    removals = openRemovals()
    await discoverThreadPulls(client, 'chat', workspace, [], removals)
    expect(removals.view()).toEqual({ chat: [forgePullKey(pull)] })
    state.turns.unshift(linked('two', '2999-01-01T00:00:00Z'))
    state.lastActiveAt = 'updated'
    await discoverThreadPulls(client, 'chat', workspace, [], removals)
    expect(openRemovals().view()).toEqual({})
  })

  it('picks up a completed request even when the active timestamp did not change', async () => {
    const { client, state } = clientFor([{ id: 'active', status: 'running', items: [] }])
    expect(await discoverThreadPulls(client, 'chat', workspace, [], removals)).toEqual([])
    state.turns = [turn('active', api)]
    expect(await discoverThreadPulls(client, 'chat', workspace, [], removals)).toMatchObject([{ path: 'example/api' }])
  })

  it('keeps the checkout inside an attached subdirectory', async () => {
    const folder = join(workspace.secondaryFolders[0], 'sub')
    mkdirSync(folder)
    expect(await threadRepositories({}, { workspacePath: folder })).toMatchObject([{ checkoutPath: folder }])
  })

  it('uses only touched additional branches and preserves watched requests across folder removal', async () => {
    const { client, state } = clientFor([{ id: 'a', status: 'completed', items: [
      { type: 'toolResult', payload: { structuredContent: { kind: 'fileChange', changes: [{ path: join(root, 'other', 'file.ts') }] } } }
    ] }])
    expect(await discoverThreadPulls(client, 'chat', workspace, [], removals)).toMatchObject([{ path: 'group/other', number: 23 }])
    state.turns.unshift(turn('b', api))
    state.lastActiveAt = 'updated'
    workspace.secondaryFolders.pop()
    expect(await discoverThreadPulls(client, 'chat', workspace, [parseForgeRefUrl(other)!], removals)).toMatchObject([
      { path: 'example/api' }, { path: 'group/other' }
    ])
  })

  it('replaces only the worktree source and notices changed origins before delivery', async () => {
    const [source, attached] = workspace.secondaryFolders
    const worktree = repository('worktree', 'git@github.com:example/api.git')
    const thread = { worktree: { path: worktree, sourceWorkspacePath: source }, cwd: source }
    const read = () => threadRepositories(thread, { workspacePath: source, secondaryFolders: [attached, attached] })
    expect(await read()).toMatchObject([{ checkoutPath: worktree, primary: true }, { checkoutPath: attached, primary: false }])
    execFileSync('git', ['-C', attached, 'remote', 'set-url', 'origin', 'git@github.com:example/changed.git'])
    expect((await read())[1].repo.path).toBe('example/changed')
  })
})

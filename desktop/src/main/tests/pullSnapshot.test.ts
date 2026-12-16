import { describe, expect, it, vi } from 'vitest'
import { createGithubForge } from '../githubForge'
import { createGitlabForge } from '../gitlabForge'
import type { PullSnapshot, PullSnapshotResult } from '../pullSnapshot'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

function snapshotOf(result: PullSnapshotResult): PullSnapshot {
  if (result.status !== 'ready') throw new Error(`not ready: ${JSON.stringify(result)}`)
  return result.snapshot
}

const checkStates = (snapshot: PullSnapshot) => Object.fromEntries(snapshot.checks.map((check) => [check.name, check.state]))
const sources = (snapshot: PullSnapshot) => Object.fromEntries(snapshot.comments.map((comment) => [comment.id, comment.source]))

describe('GitHub pull request snapshot', () => {
  const target = { provider: 'github' as const, host: 'github.com', path: 'OctoOrg/sample-app', kind: 'pull' as const, number: 42 }

  const run = (name: string, conclusion: string | null, extra: Record<string, unknown> = {}) => ({
    __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion,
    detailsUrl: `https://ci.example/${name}`, startedAt: '2026-01-01T00:00:00Z', checkSuite: null, ...extra
  })
  const workflow = (event: string) => ({ checkSuite: { workflowRun: { event, workflow: { name: 'CI' } } } })
  const comment = (id: string, login: string | null, association = 'NONE', type = 'User', databaseId?: number) => ({
    id, ...(databaseId ? { databaseId } : {}), url: `https://example/${id}`, body: id, createdAt: `2026-01-01T00:00:0${id.length % 10}Z`,
    authorAssociation: association, author: login ? { __typename: type, login } : null
  })
  const thread = (comments: unknown[], isResolved = false, id = 'PRRT_1') => ({
    id, isResolved, path: 'src/a.ts', line: null, originalLine: 7, comments: { nodes: comments }
  })

  function page(options: {
    checks?: unknown[]; checksNext?: string; threads?: unknown[]; pull?: Record<string, unknown>; oid?: string; permission?: string
  } = {}) {
    return {
      data: {
        viewer: { login: 'octo-dev' },
        repository: {
          viewerPermission: options.permission ?? 'WRITE',
          pullRequest: {
            url: 'https://github.com/OctoOrg/sample-app/pull/42', state: 'OPEN', baseRefName: 'main', isCrossRepository: false,
            mergeable: 'MERGEABLE', author: { login: 'octo-dev' },
            commits: { nodes: [{ commit: {
              oid: options.oid ?? 'c1',
              statusCheckRollup: { contexts: {
                pageInfo: { hasNextPage: Boolean(options.checksNext), endCursor: options.checksNext ?? null },
                nodes: options.checks ?? []
              } }
            } }] },
            reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: options.threads ?? [] },
            reviews: { nodes: [] }, comments: { nodes: [] }, ...options.pull
          }
        }
      }
    }
  }

  function read(...pages: unknown[]) {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(pages.shift())))
    const result = createGithubForge({ fetch, runGh: async () => 'token' }).readPullSnapshot(target)
    return { result, variables: () => fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).variables) }
  }

  it('counts a check once by name and takes its latest run', async () => {
    const { result } = read(page({ checks: [
      run('test', 'FAILURE', workflow('push')),
      run('test', 'FAILURE', workflow('pull_request')),
      run('build', 'FAILURE', { ...workflow('push'), startedAt: '2026-01-01T00:00:00Z' }),
      run('build', 'SUCCESS', { ...workflow('push'), startedAt: '2026-01-01T00:05:00Z' }),
      run('lint', 'CANCELLED'),
      run('docs', null),
      { __typename: 'StatusContext', context: 'deploy', state: 'ERROR', targetUrl: null }
    ] }))
    const snapshot = snapshotOf(await result)
    expect(snapshot.checks).toHaveLength(5)
    expect(snapshot.baseRef).toBe('main')
    expect(checkStates(snapshot)).toEqual({
      'CI / test': 'failed', 'CI / build': 'done', lint: 'done', docs: 'pending', deploy: 'failed'
    })
    expect(snapshot.checks.find((entry) => entry.name === 'CI / test')?.group).toBe('CI')
  })

  it('reads every page of checks and refuses pages from two commits', async () => {
    const paged = read(page({ checks: [run('a', 'SUCCESS')], checksNext: 'next' }), page({ checks: [run('b', 'FAILURE')] }))
    expect(checkStates(snapshotOf(await paged.result))).toEqual({ a: 'done', b: 'failed' })
    expect(paged.variables()[1]).toMatchObject({ checks: 'next' })

    const moved = read(page({ checksNext: 'next' }), page({ oid: 'c2' }))
    expect(await moved.result).toEqual({ status: 'error', error: 'unavailable' })
  })

  it('tells apart own, trusted, and outside comments', async () => {
    const { result } = read(page({
      threads: [thread([comment('bot', 'review-app', 'NONE', 'Bot', 901), comment('mine', 'octo-dev', 'OWNER')])],
      pull: { comments: { nodes: [
        comment('member', 'colleague', 'MEMBER'), comment('contributor', 'passerby', 'CONTRIBUTOR'), comment('deleted', null)
      ] } }
    }))
    const snapshot = snapshotOf(await result)
    expect(sources(snapshot)).toEqual({ bot: 'trusted', mine: 'own', member: 'trusted', contributor: 'outside', deleted: 'outside' })
    expect(snapshot.comments.find((entry) => entry.id === 'bot')).toMatchObject({
      kind: 'inline', replyId: '901', threadId: 'PRRT_1', thread: { resolved: false, path: 'src/a.ts', line: 7 }
    })
    expect(snapshot.comments.find((entry) => entry.id === 'member')?.kind).toBe('comment')
  })

  it('reports access, conflicts, and the end of the pull request', async () => {
    const fork = read(page({ permission: 'READ', pull: { isCrossRepository: true, mergeable: 'CONFLICTING', author: { login: 'other' } } }))
    expect(snapshotOf(await fork.result)).toMatchObject({ fromFork: true, canPush: false, openedByViewer: false, conflict: true })
    expect(snapshotOf(await read(page({ pull: { mergeable: 'UNKNOWN' } })).result).conflict).toBeNull()
    expect(await read(page({ pull: { state: 'MERGED' } })).result).toEqual({ status: 'ended' })
  })
})

describe('GitLab merge request snapshot', () => {
  const host = 'gitlab.example.net'
  const target = { provider: 'gitlab' as const, host, path: 'tools/app', kind: 'pull' as const, number: 21 }
  const request = {
    state: 'opened', web_url: `https://${host}/tools/app/-/merge_requests/21`, sha: 'c1', target_branch: 'main', author: { id: 1, username: 'dev' },
    source_project_id: 7, target_project_id: 7, has_conflicts: false, merge_status: 'can_be_merged',
    head_pipeline: { id: 5, project_id: 7, status: 'failed', web_url: 'https://pipeline' }
  }
  const job = (name: string, status: string, allowFailure = false, stage = 'test') => ({
    name, stage, status, allow_failure: allowFailure, web_url: `https://job/${name}`
  })
  const note = (id: number, userId: number, extra: Record<string, unknown> = {}) => ({
    id, body: `note ${id}`, author: { id: userId, username: `user${userId}` }, created_at: '2026-01-01T08:00:00.000+08:00',
    system: false, resolvable: false, ...extra
  })

  function read(options: { request?: Record<string, unknown>; jobs?: unknown[][]; discussions?: unknown[]; members?: unknown[]; visibility?: string } = {}) {
    const runGlab = vi.fn(async (args: string[]) => {
      if (args[0] === 'config') return { code: 0, stdout: args.includes('--global') ? '' : 'token', stderr: '' }
      const [path, query = ''] = args[3].split('?')
      const index = Number(/\bpage=(\d+)/.exec(query)?.[1] ?? 1) - 1
      const body = path === 'user' ? { id: 1, username: 'dev' }
        : path.endsWith('/jobs') ? options.jobs?.[index] ?? []
        : path.endsWith('/discussions') ? options.discussions ?? []
        : path.endsWith('/members/all') ? options.members ?? [{ id: 1, access_level: 30 }]
        : path.includes('/merge_requests/') ? { ...request, ...options.request }
        : { visibility: options.visibility ?? 'public' }
      return { code: 0, stdout: JSON.stringify(body), stderr: '' }
    })
    return createGitlabForge({ runGlab, env: {} }).readPullSnapshot(target)
  }

  it('reads every page of jobs and leaves out the ones allowed to fail', async () => {
    const first = Array.from({ length: 100 }, (_, index) => job(`job ${index}`, 'success'))
    const snapshot = snapshotOf(await read({ jobs: [first, [job('unit', 'failed'), job('flaky', 'failed', true), job('deploy', 'manual')]] }))
    expect(snapshot.checks).toHaveLength(103)
    expect(checkStates(snapshot)).toMatchObject({ unit: 'failed', flaky: 'done', deploy: 'done' })
  })

  it('reports the pipeline itself when no job explains its failure', async () => {
    const snapshot = snapshotOf(await read({ jobs: [[job('unit', 'success')]] }))
    expect(snapshot.checks).toContainEqual({ name: 'Pipeline', url: 'https://pipeline', state: 'failed' })
  })

  it('trusts members and leaves out activity notes', async () => {
    const snapshot = snapshotOf(await read({
      members: [{ id: 1, access_level: 40 }, { id: 2, access_level: 20 }],
      discussions: [
        { id: 'disc-1', notes: [
          note(11, 2, { resolvable: true, resolved: false, position: { new_path: 'src/a.ts', new_line: 3 } }),
          note(12, 1, { resolvable: true, resolved: false }),
          note(13, 2, { system: true })
        ] },
        { id: 'disc-2', notes: [note(14, 3)] }
      ]
    }))
    expect(snapshot.baseRef).toBe('main')
    expect(sources(snapshot)).toEqual({ 11: 'trusted', 12: 'own', 14: 'outside' })
    expect(snapshot.comments[0]).toMatchObject({
      kind: 'inline', replyId: 'disc-1', threadId: 'disc-1',
      url: `${request.web_url}#note_11`, createdAt: '2026-01-01T00:00:00.000Z', thread: { resolved: false, path: 'src/a.ts', line: 3 }
    })
    expect(snapshot.comments.find((entry) => entry.id === '14')?.thread).toBeNull()
  })

  it('trusts everyone who can comment on a private project', async () => {
    const snapshot = snapshotOf(await read({ visibility: 'private', discussions: [{ notes: [note(14, 3)] }] }))
    expect(sources(snapshot)).toEqual({ 14: 'trusted' })
  })

  it('reports access, conflicts, and the end of the merge request', async () => {
    const snapshot = snapshotOf(await read({
      request: { source_project_id: 8, has_conflicts: true, author: { id: 2 } }, members: [{ id: 1, access_level: 20 }]
    }))
    expect(snapshot).toMatchObject({ fromFork: true, canPush: false, openedByViewer: false, conflict: true })
    expect(snapshotOf(await read({ request: { merge_status: 'checking' } })).conflict).toBeNull()
    expect(await read({ request: { state: 'merged' } })).toEqual({ status: 'ended' })
  })
})

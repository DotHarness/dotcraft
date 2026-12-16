import type { ForgeRefFailure, ForgeRefTarget } from '../shared/forgeReferences'
import { byCreation, mergeChecksByName, type PullCheck, type PullCheckState, type PullComment, type PullSnapshotResult } from './pullSnapshot'

type ApiOutcome<T> = { ok: true; body: T } | { ok: false; failure: ForgeRefFailure }
export type GitlabApi = <T>(endpoint: string) => Promise<ApiOutcome<T>>

const PAGE_SIZE = 100
const MAX_PAGES = 10
const DEVELOPER_ACCESS = 30
const RUNNING_STATUSES = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled'])
const SETTLED_MERGE_STATUSES = new Set(['can_be_merged', 'cannot_be_merged'])

interface User {
  id: number
  username: string
}

interface MergeRequest {
  state: string
  web_url: string
  sha: string
  target_branch?: string
  author: User | null
  source_project_id: number
  target_project_id: number
  has_conflicts: boolean
  merge_status: string
  head_pipeline: { id: number; project_id: number; status: string; web_url: string } | null
}

interface Job {
  name: string
  stage?: string
  status: string
  allow_failure: boolean
  web_url: string
}

interface Note {
  id: number
  body: string
  author: User | null
  created_at: string
  system: boolean
  resolvable: boolean
  resolved?: boolean
  position?: { new_path?: string | null; old_path?: string | null; new_line?: number | null; old_line?: number | null } | null
}

function statusState(status: string): PullCheckState {
  if (status === 'failed') return 'failed'
  return RUNNING_STATUSES.has(status) ? 'pending' : 'done'
}

function checksFrom(pipeline: NonNullable<MergeRequest['head_pipeline']>, jobs: Job[]): PullCheck[] {
  const checks = jobs.map((job): PullCheck => ({
    name: job.name,
    url: job.web_url,
    state: job.status === 'failed' && job.allow_failure ? 'done' : statusState(job.status),
    ...(job.stage ? { group: job.stage } : {})
  }))
  // External statuses, child pipelines, and configuration errors decide the pipeline without showing up as jobs.
  const state = statusState(pipeline.status)
  if (state !== 'done' && !checks.some((check) => check.state === state)) {
    checks.push({ name: 'Pipeline', url: pipeline.web_url, state })
  }
  return mergeChecksByName(checks)
}

export async function readGitlabPullSnapshot(api: GitlabApi, target: ForgeRefTarget): Promise<PullSnapshotResult> {
  const project = `projects/${encodeURIComponent(target.path)}`
  const endpoint = `${project}/merge_requests/${target.number}`

  async function list<T>(path: string): Promise<ApiOutcome<T[]>> {
    const items: T[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const outcome = await api<T[]>(`${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE_SIZE}&page=${page}`)
      if (!outcome.ok) return outcome
      items.push(...outcome.body)
      if (outcome.body.length < PAGE_SIZE) return { ok: true, body: items }
    }
    return { ok: false, failure: { status: 'error', error: 'unavailable' } }
  }

  const [viewer, read] = await Promise.all([api<User>('user'), api<MergeRequest>(endpoint)])
  if (!viewer.ok) return viewer.failure
  if (!read.ok) return read.failure
  const request = read.body
  if (request.state === 'merged' || request.state === 'closed') return { status: 'ended' }

  const pipeline = request.head_pipeline
  const [details, jobs, discussions] = await Promise.all([
    api<{ visibility: string }>(project),
    pipeline
      ? list<Job>(`projects/${pipeline.project_id}/pipelines/${pipeline.id}/jobs`)
      : Promise.resolve<ApiOutcome<Job[]>>({ ok: true, body: [] }),
    list<{ id?: string; notes: Note[] }>(`${endpoint}/discussions`)
  ])
  if (!details.ok) return details.failure
  if (!jobs.ok) return jobs.failure
  if (!discussions.ok) return discussions.failure

  const viewerId = viewer.body.id
  const threads = discussions.body.map(({ id, notes }) => ({
    id,
    notes: notes.filter((note) => !note.system && note.body.trim())
  }))
  const userIds = [...new Set([viewerId, ...threads.flatMap(({ notes }) => notes).flatMap((note) => (note.author ? [note.author.id] : []))])]
  const members = new Map<number, number>()
  for (let start = 0; start < userIds.length; start += PAGE_SIZE) {
    const query = userIds.slice(start, start + PAGE_SIZE).map((id) => `user_ids[]=${id}`).join('&')
    const outcome = await list<{ id: number; access_level: number }>(`${project}/members/all?${query}`)
    if (!outcome.ok) return outcome.failure
    for (const member of outcome.body) members.set(member.id, Math.max(member.access_level, members.get(member.id) ?? 0))
  }

  // Only people given access can comment on a private project, including accounts that are not its members.
  const trusted = (author: User | null): boolean =>
    details.body.visibility === 'private' || (author !== null && members.has(author.id))
  const comments = threads.flatMap(({ id: discussionId, notes }) => {
    const resolvable = notes.filter((note) => note.resolvable)
    const position = notes[0]?.position
    const thread: PullComment['thread'] = resolvable.length > 0
      ? {
          resolved: resolvable.every((note) => note.resolved),
          path: position?.new_path ?? position?.old_path ?? '',
          line: position?.new_line ?? position?.old_line ?? null
        }
      : null
    return notes.map((note): PullComment => ({
      id: String(note.id),
      kind: thread ? 'inline' : 'comment',
      ...(discussionId ? { replyId: discussionId } : {}),
      ...(thread && discussionId ? { threadId: discussionId } : {}),
      source: note.author?.id === viewerId ? 'own' : trusted(note.author) ? 'trusted' : 'outside',
      author: note.author?.username ?? 'ghost',
      body: note.body,
      url: `${request.web_url}#note_${note.id}`,
      createdAt: new Date(note.created_at).toISOString(),
      thread
    }))
  })

  return {
    status: 'ready',
    snapshot: {
      url: request.web_url,
      commit: request.sha,
      ...(request.target_branch ? { baseRef: request.target_branch } : {}),
      fromFork: request.source_project_id !== request.target_project_id,
      openedByViewer: request.author?.id === viewerId,
      canPush: (members.get(viewerId) ?? 0) >= DEVELOPER_ACCESS,
      conflict: SETTLED_MERGE_STATUSES.has(request.merge_status) ? request.has_conflicts : null,
      checks: pipeline ? checksFrom(pipeline, jobs.body) : [],
      comments: comments.sort(byCreation)
    }
  }
}

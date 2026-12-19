import { isHiddenThread } from '../../shared/hiddenThreads'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { isOwnedThreadId } from '../../shared/ownedThreads'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import type { WorkspaceProjectKind, WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { isRemoteProject, projectIdentity } from '../components/sidebar/projectThreads'
import type { ThreadSummary } from '../types/thread'
import { fuzzyScore } from './fuzzyMatch'
import { isSubAgentThread } from './subAgentThreads'
import { threadMentionTitle } from './threadReferences'
import { isThreadRuntimeActive } from './threadRuntime'

const EMPTY_QUERY_PROJECT_LIMIT = 5
const QUERY_PROJECT_LIMIT = 8
const EMPTY_QUERY_CHAT_LIMIT = 5
const QUERY_CHAT_LIMIT = 8

export interface ProjectMentionItem {
  projectId: string
  name: string
  detail: string
  kind: WorkspaceProjectKind
  running: boolean
  pinned: boolean
  lastOpenedMs: number
}

export interface CrossProjectThreadMentionItem {
  thread: ThreadSummary
  projectId: string
  projectName: string
  status?: 'running' | 'waiting'
  lastActiveMs: number
}

function isReachableProject(project: WorkspaceProjectSummary): boolean {
  if (!isRemoteProject(project)) return true
  return project.running || project.state === 'foreground' || project.state === 'secondary'
}

function projectDisplayName(project: WorkspaceProjectSummary, chatLabel: string): string {
  return project.kind === 'chat' ? chatLabel : project.name
}

function projectDetail(project: WorkspaceProjectSummary): string {
  if (project.kind === 'chat') return ''
  if (project.remote?.displayPath) return project.remote.displayPath
  if (project.remote?.serverName) return project.remote.serverName
  return project.primaryFolder || project.path
}

function parseTimestamp(value: string | undefined): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function collectReachableProjects(
  projects: readonly WorkspaceProjectSummary[],
  chat: WorkspaceProjectSummary | null,
  chatLabel: string
): ProjectMentionItem[] {
  const seen = new Set<string>()
  const out: ProjectMentionItem[] = []
  const candidates = chat ? [...projects, chat] : [...projects]

  for (const project of candidates) {
    if (!isReachableProject(project)) continue
    const projectId = projectIdentity(project)
    const key = normalizeWorkspaceProjectKey(projectId)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({
      projectId,
      name: projectDisplayName(project, chatLabel),
      detail: projectDetail(project),
      kind: project.kind ?? 'local',
      running: project.running || project.state === 'foreground' || project.state === 'secondary',
      pinned: project.pinned,
      lastOpenedMs: parseTimestamp(project.lastOpenedAt)
    })
  }

  return out.sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
    if (left.running !== right.running) return left.running ? -1 : 1
    if (left.lastOpenedMs !== right.lastOpenedMs) return right.lastOpenedMs - left.lastOpenedMs
    return left.name.localeCompare(right.name)
  })
}

function spaceFirst<T extends { projectId: string }>(items: readonly T[], spaceProjectIds: readonly string[]): T[] {
  const inSpace = new Set(spaceProjectIds.map(normalizeWorkspaceProjectKey))
  const belongs = (item: T): boolean => inSpace.has(normalizeWorkspaceProjectKey(item.projectId))
  return [...items.filter(belongs), ...items.filter((item) => !belongs(item))]
}

export function searchProjectMentions(
  items: readonly ProjectMentionItem[],
  query: string,
  excludedProjectIds: readonly string[],
  spaceProjectIds: readonly string[] = []
): ProjectMentionItem[] {
  const skipped = new Set(excludedProjectIds.map(normalizeWorkspaceProjectKey))
  const available = items.filter((item) => !skipped.has(normalizeWorkspaceProjectKey(item.projectId)))
  const trimmed = query.trim()
  if (!trimmed) return spaceFirst(available, spaceProjectIds).slice(0, EMPTY_QUERY_PROJECT_LIMIT)

  const matches = available
    .map((item) => ({
      item,
      score: Math.max(fuzzyScore(item.name, trimmed) * 2, fuzzyScore(item.detail, trimmed))
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score
      if (left.item.running !== right.item.running) return left.item.running ? -1 : 1
      return right.item.lastOpenedMs - left.item.lastOpenedMs
    })
    .map((entry) => entry.item)
  return spaceFirst(matches, spaceProjectIds).slice(0, QUERY_PROJECT_LIMIT)
}

function isThreadSummaryLike(value: unknown): value is ThreadSummary {
  return typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'
}

function deriveThreadStatus(
  thread: ThreadSummary,
  linked: LinkedChatSummary | undefined,
  runningIds: ReadonlySet<string>,
  waitingIds: ReadonlySet<string>
): 'running' | 'waiting' | undefined {
  if (
    linked?.waitingFor ||
    linked?.status === 'waitingForInput' ||
    waitingIds.has(thread.id) ||
    thread.runtime?.waitingOnApproval ||
    thread.runtime?.waitingOnInput ||
    thread.runtime?.waitingOnPlanConfirmation
  ) {
    return 'waiting'
  }
  if (linked?.status === 'running' || runningIds.has(thread.id) || isThreadRuntimeActive(thread.runtime)) {
    return 'running'
  }
  return undefined
}

function statusPriority(status: 'running' | 'waiting' | undefined): number {
  if (status === 'waiting') return 2
  if (status === 'running') return 1
  return 0
}

export interface CollectCrossProjectThreadsOptions {
  projects: readonly WorkspaceProjectSummary[]
  chat: WorkspaceProjectSummary | null
  chatLabel: string
  linkedChats?: readonly LinkedChatSummary[]
  runningTurnThreadIds?: ReadonlySet<string>
  waitingThreadIds?: ReadonlySet<string>
}

export function collectCrossProjectThreads({
  projects,
  chat,
  chatLabel,
  linkedChats = [],
  runningTurnThreadIds = new Set<string>(),
  waitingThreadIds = new Set<string>()
}: CollectCrossProjectThreadsOptions): CrossProjectThreadMentionItem[] {
  const linkedByThread = new Map<string, LinkedChatSummary>()
  for (const linked of linkedChats) {
    linkedByThread.set(linked.threadId, linked)
  }

  const byKey = new Map<string, CrossProjectThreadMentionItem>()
  const chatProjectKey = chat ? normalizeWorkspaceProjectKey(projectIdentity(chat)) : null
  const sources = chat ? [...projects, chat] : [...projects]

  for (const project of sources) {
    if (!isReachableProject(project)) continue
    const projectId = projectIdentity(project)
    const projectName = projectDisplayName(project, chatLabel)
    for (const raw of project.threads) {
      if (!isThreadSummaryLike(raw)) continue
      if (raw.status === 'archived' || isHiddenThread(raw) || isSubAgentThread(raw) || isOwnedThreadId(raw.id)) {
        continue
      }
      const key = `${normalizeWorkspaceProjectKey(projectId)}:${raw.id}`
      if (byKey.has(key)) continue
      const linked = linkedByThread.get(raw.id)
      byKey.set(key, {
        thread: raw,
        projectId,
        projectName,
        status: deriveThreadStatus(raw, linked, runningTurnThreadIds, waitingThreadIds),
        lastActiveMs: Math.max(parseTimestamp(raw.lastActiveAt), parseTimestamp(raw.createdAt))
      })
    }
  }

  for (const linked of linkedChats) {
    if (isOwnedThreadId(linked.threadId)) continue
    const key = `${normalizeWorkspaceProjectKey(linked.projectId)}:${linked.threadId}`
    if (byKey.has(key)) continue
    const synthetic: ThreadSummary = {
      id: linked.threadId,
      displayName: linked.title,
      status: 'active',
      originChannel: 'dotcraft-desktop',
      createdAt: linked.createdAt,
      lastActiveAt: linked.createdAt
    }
    byKey.set(key, {
      thread: synthetic,
      projectId: linked.projectId,
      projectName: chatProjectKey && normalizeWorkspaceProjectKey(linked.projectId) === chatProjectKey
        ? chatLabel
        : linked.projectName,
      status: deriveThreadStatus(synthetic, linked, runningTurnThreadIds, waitingThreadIds),
      lastActiveMs: parseTimestamp(linked.createdAt)
    })
  }

  return [...byKey.values()].sort((left, right) => {
    const priorityDiff = statusPriority(right.status) - statusPriority(left.status)
    if (priorityDiff !== 0) return priorityDiff
    return right.lastActiveMs - left.lastActiveMs
  })
}

export function searchCrossProjectThreads(
  items: readonly CrossProjectThreadMentionItem[],
  query: string,
  excludedThreadIds: readonly string[],
  spaceProjectIds: readonly string[] = []
): CrossProjectThreadMentionItem[] {
  const skipped = new Set(excludedThreadIds)
  const available = items.filter((item) => !skipped.has(item.thread.id))
  const trimmed = query.trim()
  if (!trimmed) return spaceFirst(available, spaceProjectIds).slice(0, EMPTY_QUERY_CHAT_LIMIT)

  const matches = available
    .map((item) => {
      const title = threadMentionTitle(item.thread)
      const score = Math.max(
        fuzzyScore(title, trimmed) * 2,
        fuzzyScore(item.projectName, trimmed),
        fuzzyScore(`${title} ${item.projectName}`, trimmed)
      )
      return { item, score }
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score
      const priorityDiff = statusPriority(right.item.status) - statusPriority(left.item.status)
      if (priorityDiff !== 0) return priorityDiff
      return right.item.lastActiveMs - left.item.lastActiveMs
    })
    .map((entry) => entry.item)
  return spaceFirst(matches, spaceProjectIds).slice(0, QUERY_CHAT_LIMIT)
}

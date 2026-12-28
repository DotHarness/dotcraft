import type { LinkedChatSummary } from '../../shared/linkedChats'
import { isOwnedThreadId } from '../../shared/ownedThreads'
import { isRemoteProjectKey, normalizeWorkspaceProjectKey, sameWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { supportsRemoteThreadTools, type WorkspaceProjectKind, type WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { isRemoteProject, projectIdentity, visibleProjectThreads } from '../components/sidebar/projectThreads'
import { getThreadConnection } from '../stores/threadConnectionStore'
import type { ThreadSummary } from '../types/thread'
import { fuzzyScore } from './fuzzyMatch'
import { threadMentionKey, threadMentionTitle } from './threadReferences'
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

export interface ThreadMentionItem {
  key: string
  thread: ThreadSummary
  projectId: string
  projectName: string
  status?: 'running' | 'waiting'
  lastActiveMs: number
}

function isReachableProject(project: WorkspaceProjectSummary): boolean {
  if (!isRemoteProject(project)) return true
  return supportsRemoteThreadTools(project.remote?.source) &&
    (project.state === 'foreground' || project.state === 'secondary')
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

function spaceFirst<T extends { projectId: string }>(items: T[], spaceProjectIds: readonly string[]): T[] {
  if (spaceProjectIds.length === 0) return items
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

function deriveThreadStatus(
  thread: ThreadSummary,
  linked?: LinkedChatSummary,
  liveStatus?: ThreadMentionItem['status']
): 'running' | 'waiting' | undefined {
  if (
    linked?.waitingFor ||
    linked?.status === 'waitingForInput' ||
    liveStatus === 'waiting' ||
    thread.runtime?.waitingOnApproval ||
    thread.runtime?.waitingOnInput ||
    thread.runtime?.waitingOnPlanConfirmation
  ) {
    return 'waiting'
  }
  if (linked?.status === 'running' || liveStatus === 'running' || isThreadRuntimeActive(thread.runtime)) {
    return 'running'
  }
  return undefined
}

function statusPriority(status: 'running' | 'waiting' | undefined): number {
  if (status === 'waiting') return 2
  if (status === 'running') return 1
  return 0
}

interface ThreadMentionDirectory {
  projects: readonly WorkspaceProjectSummary[]
  chat: WorkspaceProjectSummary | null
  sourceProjectId: string
  threadListProjectKey: string | null
  threadList: ThreadSummary[]
}

interface ThreadMentionProject {
  projectId: string
  name: string | null
  threads: unknown[]
}

export function threadMentionProjects({
  projects, chat, sourceProjectId, threadListProjectKey, threadList
}: ThreadMentionDirectory): ThreadMentionProject[] {
  const sources = chat ? [...projects, chat] : projects
  const remote = isRemoteProjectKey(sourceProjectId)
  const entries = sources
    .filter((project) => remote
      ? sameWorkspaceProjectKey(projectIdentity(project), sourceProjectId)
      : isReachableProject(project))
    .map((project) => {
      const projectId = projectIdentity(project)
      return {
        projectId,
        name: project.kind === 'chat' ? null : project.name,
        threads: sameWorkspaceProjectKey(threadListProjectKey, projectId) ? threadList : project.threads
      }
    })
  if (sameWorkspaceProjectKey(threadListProjectKey, sourceProjectId) &&
      !entries.some((entry) => sameWorkspaceProjectKey(entry.projectId, sourceProjectId))) {
    entries.push({ projectId: sourceProjectId, name: '', threads: threadList })
  }
  return entries
}

interface CollectThreadMentionsOptions {
  projects: readonly ThreadMentionProject[]
  chatLabel: string
  linkedChats?: readonly LinkedChatSummary[]
  threadListProjectKey?: string | null
  runningTurnThreadIds?: ReadonlySet<string>
  waitingThreadIds?: ReadonlySet<string>
}

export function collectThreadMentions({
  projects,
  chatLabel,
  linkedChats = [],
  threadListProjectKey,
  runningTurnThreadIds,
  waitingThreadIds
}: CollectThreadMentionsOptions): ThreadMentionItem[] {
  function liveStatus(projectId: string, threadId: string): ThreadMentionItem['status'] {
    const waiting = waitingThreadIds?.has(threadId)
    if (!waiting && !runningTurnThreadIds?.has(threadId)) return
    const owner = getThreadConnection(threadId)?.connectionKey ?? threadListProjectKey
    if (sameWorkspaceProjectKey(owner, projectId)) return waiting ? 'waiting' : 'running'
  }

  const linkedByThread = new Map(linkedChats.map((linked) => [threadMentionKey(linked.projectId, linked.threadId), linked]))
  const byKey = new Map<string, ThreadMentionItem>()
  const names = new Map<string, string>()
  for (const { projectId, name, threads } of projects) {
    const projectKey = normalizeWorkspaceProjectKey(projectId)
    const projectName = name ?? chatLabel
    names.set(projectKey, projectName)
    for (const thread of visibleProjectThreads(threads)) {
      const key = threadMentionKey(projectId, thread.id)
      byKey.set(key, {
        key,
        thread,
        projectId,
        projectName,
        status: deriveThreadStatus(thread, linkedByThread.get(key), liveStatus(projectId, thread.id)),
        lastActiveMs: Math.max(parseTimestamp(thread.lastActiveAt), parseTimestamp(thread.createdAt))
      })
    }
  }

  for (const linked of linkedChats) {
    if (isOwnedThreadId(linked.threadId)) continue
    const projectKey = normalizeWorkspaceProjectKey(linked.projectId)
    if (isRemoteProjectKey(projectKey) && !names.has(projectKey)) continue
    const key = threadMentionKey(linked.projectId, linked.threadId)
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
      key,
      thread: synthetic,
      projectId: linked.projectId,
      projectName: names.get(projectKey) ?? linked.projectName,
      status: deriveThreadStatus(synthetic, linked, liveStatus(linked.projectId, linked.threadId)),
      lastActiveMs: parseTimestamp(linked.createdAt)
    })
  }

  return [...byKey.values()].sort((left, right) => {
    const priorityDiff = statusPriority(right.status) - statusPriority(left.status)
    if (priorityDiff !== 0) return priorityDiff
    return right.lastActiveMs - left.lastActiveMs
  })
}

export function searchThreadMentions(
  items: readonly ThreadMentionItem[],
  query: string,
  excludedThreadKeys: readonly string[],
  spaceProjectIds: readonly string[] = [],
  content?: { threads: ThreadSummary[]; projectId: string; projectName: string }
): ThreadMentionItem[] {
  const skipped = new Set(excludedThreadKeys)
  const available = items.filter((item) => !skipped.has(item.key))
  const trimmed = query.trim()
  if (!trimmed) return spaceFirst(available, spaceProjectIds).slice(0, EMPTY_QUERY_CHAT_LIMIT)

  const matches = available
    .map((item) => ({ item, score: threadMatchScore(item, trimmed) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score
      const priorityDiff = statusPriority(right.item.status) - statusPriority(left.item.status)
      if (priorityDiff !== 0) return priorityDiff
      return right.item.lastActiveMs - left.item.lastActiveMs
    })
    .map((entry) => entry.item)
  const results = spaceFirst(matches, spaceProjectIds).slice(0, QUERY_CHAT_LIMIT)
  if (content && results.length < QUERY_CHAT_LIMIT) {
    for (const item of results) skipped.add(item.key)
    for (const thread of visibleProjectThreads(content.threads)) {
      const key = threadMentionKey(content.projectId, thread.id)
      if (skipped.has(key)) continue
      skipped.add(key)
      results.push({
        key,
        thread,
        projectId: content.projectId,
        projectName: content.projectName,
        status: available.find((item) => item.key === key)?.status ?? deriveThreadStatus(thread),
        lastActiveMs: parseTimestamp(thread.lastActiveAt)
      })
      if (results.length === QUERY_CHAT_LIMIT) break
    }
  }
  return results
}

export function threadMatchScore(item: ThreadMentionItem, query: string): number {
  const title = threadMentionTitle(item.thread)
  const combined = `${title} ${item.projectName}`
  return Math.max(
    fuzzyScore(title, query) * 2,
    fuzzyScore(item.projectName, query),
    fuzzyScore(combined, query),
    combined.toLowerCase().includes(query.toLowerCase()) ? 1 : 0
  )
}

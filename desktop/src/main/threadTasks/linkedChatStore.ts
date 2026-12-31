import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ForgePullSummary } from '../../shared/forgeReferences'
import type { LinkedChatGit, LinkedChatOutcome, LinkedChatProgress, LinkedChatRequest, LinkedChatStatus, LinkedChatTodo, LinkedChatWait } from '../../shared/linkedChats'

import { linkedChatDetail, type LinkedChatLines } from './linkedChatDetail'

export type { LinkedChatGit, LinkedChatOutcome, LinkedChatRequest, LinkedChatStatus, LinkedChatWait }

export interface LinkedChatRef {
  threadId: string
  projectId: string
  workspacePath: string
}

export interface LinkedChatChild extends LinkedChatRef {
  projectName: string
  title: string
}

export interface LinkedChat {
  parent: LinkedChatRef
  child: LinkedChatChild
  status: LinkedChatStatus
  followed?: true
  waitingFor?: LinkedChatWait
  question?: string
  detail?: string
  progress?: LinkedChatProgress
  todos?: LinkedChatTodo[]
  unread?: true
  git?: LinkedChatGit
  pulls?: ForgePullSummary[]
  backgroundTerminals?: number
  createdAt: string
}

export interface ChatReport {
  notificationId: string
  turnId: string
  turnStartedAt?: string
  status: LinkedChatOutcome | 'waitingForInput'
  wait?: LinkedChatRequest
  summary: string
  result?: string
  /** False when the person took part in a started chat's Turn, so the report waits for the parent's next Turn. */
  wake?: false
}

export interface StoredLinkedChat extends Omit<LinkedChat, 'detail'> {
  lines?: LinkedChatLines
  lastOutcome?: LinkedChatOutcome
  lastReportedTurnId?: string
  lastReportedTurnStartedAt?: string
  reportedWaits?: { turnId: string; kinds: LinkedChatRequest[] }
  stoppedTurnId?: string
  pending: ChatReport[]
}

export function linkedChatRefKey(ref: LinkedChatRef): string {
  return JSON.stringify([ref.projectId, ref.threadId])
}

export function viewLinkedChat(link: StoredLinkedChat): LinkedChat {
  const { parent, child, status, followed, waitingFor, question, progress, todos, unread, git, backgroundTerminals, createdAt } = link
  const detail = linkedChatDetail(link)
  return {
    parent: { ...parent },
    child: { ...child },
    status,
    ...(followed ? { followed } : {}),
    ...(waitingFor ? { waitingFor } : {}),
    ...(question ? { question } : {}),
    ...(detail ? { detail } : {}),
    ...(progress ? { progress: { ...progress } } : {}),
    ...(todos?.length ? { todos: todos.map((todo) => ({ ...todo })) } : {}),
    ...(unread ? { unread } : {}),
    ...(git ? { git: { ...git } } : {}),
    ...(link.pulls?.length ? { pulls: link.pulls } : {}),
    ...(backgroundTerminals ? { backgroundTerminals } : {}),
    createdAt
  }
}

function refOf({ threadId, projectId, workspacePath }: LinkedChatRef): LinkedChatRef {
  return { threadId, projectId, workspacePath }
}

function linkKey({ parent, child }: { parent: Pick<LinkedChatRef, 'threadId' | 'projectId'>; child: Pick<LinkedChatRef, 'threadId' | 'projectId'> }): string {
  return JSON.stringify([parent.projectId, parent.threadId, child.projectId, child.threadId])
}

/** A removed link, kept so the caller does not follow that chat again unasked. */
interface StoppedLink {
  parent: LinkedChatRef
  child: LinkedChatRef
}

export class LinkedChatStore {
  private readonly links = new Map<string, StoredLinkedChat>()
  private readonly stopped = new Map<string, StoppedLink>()
  private readonly archived = new Map<string, StoredLinkedChat[]>()

  constructor(private readonly filePath: string | null, private readonly onSaved?: () => void) {
    if (!filePath) return
    try {
      const { links, stopped } = JSON.parse(readFileSync(filePath, 'utf8')) as { links: StoredLinkedChat[]; stopped: StoppedLink[] }
      for (const link of links) {
        if (Array.isArray(link.pending)) this.links.set(linkKey(link), link)
      }
      for (const link of stopped) this.stopped.set(linkKey(link), link)
    } catch {
      this.links.clear()
      this.stopped.clear()
    }
  }

  all(): StoredLinkedChat[] {
    return [...this.links.values()]
  }

  get(link: Pick<LinkedChat, 'parent' | 'child'>): StoredLinkedChat | undefined {
    return this.links.get(linkKey(link))
  }

  add(
    parent: LinkedChatRef,
    child: LinkedChatChild,
    initial?: Partial<Pick<StoredLinkedChat, 'followed' | 'status' | 'lastOutcome' | 'lastReportedTurnId' | 'lastReportedTurnStartedAt'>>
  ): StoredLinkedChat {
    const key = linkKey({ parent, child })
    const existing = this.links.get(key)
    if (existing) return existing
    this.stopped.delete(key)
    const link: StoredLinkedChat = {
      parent: { ...parent },
      child: { ...child },
      status: 'idle',
      createdAt: new Date().toISOString(),
      pending: [],
      ...initial
    }
    this.links.set(key, link)
    this.save()
    return link
  }

  setPulls(projectId: string, threadId: string, pulls: ForgePullSummary[]): void {
    let changed = false
    for (const link of this.links.values()) {
      if (link.child.projectId !== projectId || link.child.threadId !== threadId) continue
      if (JSON.stringify(link.pulls ?? []) === JSON.stringify(pulls)) continue
      link.pulls = pulls
      changed = true
    }
    if (changed) this.save()
  }

  removeLink(link: Pick<LinkedChat, 'parent' | 'child'>): void {
    const key = linkKey(link)
    this.links.delete(key)
    this.stopped.set(key, { parent: refOf(link.parent), child: refOf(link.child) })
    this.save()
  }

  wasStopped(parent: LinkedChatRef, child: Pick<LinkedChatRef, 'threadId' | 'projectId'>): boolean {
    return this.stopped.has(linkKey({ parent, child }))
  }

  stoppedChildren(parentThreadId: string): Array<Pick<LinkedChatRef, 'threadId' | 'projectId'>> {
    return [...this.stopped.values()].filter(({ parent }) => parent.threadId === parentThreadId).map(({ child }) => child)
  }

  wouldCycle(parent: LinkedChatRef, child: LinkedChatRef): boolean {
    const parentKey = linkedChatRefKey(parent)
    const targets = new Map<string, string[]>()
    for (const link of this.links.values()) {
      const key = linkedChatRefKey(link.parent)
      const next = targets.get(key) ?? []
      next.push(linkedChatRefKey(link.child))
      targets.set(key, next)
    }
    const pending = [linkedChatRefKey(child)]
    const visited = new Set<string>()
    for (const key of pending) {
      if (key === parentKey) return true
      if (visited.has(key)) continue
      visited.add(key)
      pending.push(...(targets.get(key) ?? []))
    }
    return false
  }

  remove(ref: LinkedChatRef): boolean {
    this.archived.delete(linkedChatRefKey(ref))
    return this.drop(ref)
  }

  archive(ref: LinkedChatRef): boolean {
    const key = linkedChatRefKey(ref)
    const links = this.all().filter(link => linkedChatRefKey(link.child) === key)
    if (links.length) this.archived.set(key, links)
    return this.drop(ref)
  }

  unarchive(ref: LinkedChatRef): StoredLinkedChat[] {
    const key = linkedChatRefKey(ref)
    const links = this.archived.get(key)
    if (!links) return []
    this.archived.delete(key)
    for (const link of links) this.links.set(linkKey(link), link)
    this.save()
    return links
  }

  private drop(ref: LinkedChatRef): boolean {
    let changed = false
    const key = linkedChatRefKey(ref)
    this.forgetArchived(parent => linkedChatRefKey(parent) === key)
    for (const links of [this.links, this.stopped]) {
      for (const [id, link] of links) {
        if (linkedChatRefKey(link.parent) !== key && linkedChatRefKey(link.child) !== key) continue
        links.delete(id)
        changed = true
      }
    }
    if (changed) this.save()
    return changed
  }

  removeForParent(parentThreadId: string): boolean {
    let changed = false
    this.forgetArchived(parent => parent.threadId === parentThreadId)
    for (const links of [this.links, this.stopped]) {
      for (const [id, link] of links) {
        if (link.parent.threadId !== parentThreadId) continue
        links.delete(id)
        changed = true
      }
    }
    if (changed) this.save()
    return changed
  }

  private forgetArchived(isGone: (parent: LinkedChatRef) => boolean): void {
    for (const [key, links] of this.archived) this.archived.set(key, links.filter(link => !isGone(link.parent)))
  }

  save(): void {
    this.onSaved?.()
    if (!this.filePath) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify({ links: this.all(), stopped: [...this.stopped.values()] }), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      console.warn('[linkedChats] failed to save linked chats', error)
    }
  }
}

import type { ForgeRefFailure } from '../shared/forgeReferences'

export type PullCheckState = 'failed' | 'pending' | 'done'

export interface PullCheck {
  name: string
  url: string
  state: PullCheckState
  group?: string
}

export type PullCommentKind = 'inline' | 'review' | 'comment'

export interface PullComment {
  id: string
  kind?: PullCommentKind
  replyId?: string
  threadId?: string
  source: 'own' | 'trusted' | 'outside'
  author: string
  body: string
  url: string
  createdAt: string
  thread: { resolved: boolean; path: string; line: number | null } | null
}

export interface PullSnapshot {
  url: string
  commit: string
  baseRef?: string
  fromFork: boolean
  openedByViewer: boolean
  canPush: boolean
  /** Null while the forge works out whether the branch can be merged. */
  conflict: boolean | null
  checks: PullCheck[]
  comments: PullComment[]
}

export type PullSnapshotResult = { status: 'ready'; snapshot: PullSnapshot } | { status: 'ended' } | ForgeRefFailure

const STATE_RANK: Record<PullCheckState, number> = { failed: 2, pending: 1, done: 0 }

export function mergeChecksByName(checks: PullCheck[]): PullCheck[] {
  const byName = new Map<string, PullCheck>()
  for (const check of checks) {
    const known = byName.get(check.name)
    if (!known || STATE_RANK[check.state] > STATE_RANK[known.state]) byName.set(check.name, check)
  }
  return [...byName.values()]
}

export function byCreation(left: PullComment, right: PullComment): number {
  return left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0
}

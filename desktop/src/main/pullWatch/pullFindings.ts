import type { PullCheck, PullComment, PullSnapshot } from '../pullSnapshot'

const MAX_COMMENTS = 20

export interface ReportedFindings {
  commit: string
  checks: string[]
  conflict: boolean
  comments: string[]
}

export type ConflictKind = 'new' | 'persisted'

export interface PullFindings {
  commit: string
  baseRef?: string
  failedChecks: PullCheck[]
  conflict: ConflictKind | false
  comments: PullComment[]
  omittedComments: string[]
}

export type AutoFixAvailability = 'available' | 'notYours' | 'fork' | 'noPush'

export function autoFixAvailability(snapshot: PullSnapshot): AutoFixAvailability {
  if (!snapshot.openedByViewer) return 'notYours'
  if (snapshot.fromFork) return 'fork'
  return snapshot.canPush ? 'available' : 'noPush'
}

export function startReport(snapshot: PullSnapshot): ReportedFindings {
  return {
    commit: snapshot.commit,
    checks: [],
    conflict: false,
    comments: snapshot.comments.filter((comment) => !comment.thread).map((comment) => comment.id)
  }
}

export function newFindings(snapshot: PullSnapshot, reported: ReportedFindings): PullFindings | null {
  const sameCommit = reported.commit === snapshot.commit
  const reportedChecks = new Set(sameCommit ? reported.checks : [])
  const reportedComments = new Set(reported.comments)
  const unread = snapshot.comments.filter(
    (comment) => comment.source !== 'own' && !comment.thread?.resolved && !reportedComments.has(comment.id)
  )
  const conflict: ConflictKind | false = snapshot.conflict === true && !(sameCommit && reported.conflict)
    ? (reported.conflict ? 'persisted' : 'new')
    : false
  const findings: PullFindings = {
    commit: snapshot.commit,
    ...(snapshot.baseRef ? { baseRef: snapshot.baseRef } : {}),
    failedChecks: snapshot.checks.filter((check) => check.state === 'failed' && !reportedChecks.has(check.name)),
    conflict,
    comments: unread.filter((comment) => comment.source === 'trusted').slice(0, MAX_COMMENTS),
    omittedComments: unread.filter((comment) => comment.source === 'outside').map((comment) => comment.id)
  }
  return findings.failedChecks.length > 0 || findings.conflict || findings.comments.length > 0 ? findings : null
}

export function addReported(reported: ReportedFindings, findings: PullFindings): ReportedFindings {
  const sameCommit = reported.commit === findings.commit
  return {
    commit: findings.commit,
    checks: [...(sameCommit ? reported.checks : []), ...findings.failedChecks.map((check) => check.name)],
    conflict: Boolean(findings.conflict) || (sameCommit && reported.conflict),
    comments: [...reported.comments, ...findings.comments.map((comment) => comment.id), ...findings.omittedComments]
  }
}

import { useEffect, useMemo } from 'react'
import { useStore } from 'zustand'
import {
  changesEntry,
  changesReviewFor,
  currentChangesSource,
  sameChangesEntry,
  threadGitReview,
  type ChangeTotalsByPath,
  type ChangesEntry,
  type ChangesSource,
  type ThreadGitReview
} from '../stores/changesReview'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useSourceControlStore } from '../stores/sourceControlStore'
import { useThreadStore } from '../stores/threadStore'
import { latestTurnDiff } from '../stores/turnDiffs'
import { desktopWorkflowRunClient } from '../stores/workflowRunStore'
import { threadReviewRoots } from '../utils/threadRoots'

export const desktopChangesReview = changesReviewFor(desktopWorkflowRunClient)

const NO_GIT: ThreadGitReview = { git: false, sources: {} }

function gitReviewEnabled(): boolean {
  const { capabilities } = useConnectionStore.getState()
  const { effectiveProvider, gitReview } = useSourceControlStore.getState()
  return capabilities?.sourceControlManagement === true && effectiveProvider === 'git' && gitReview
}

function useGitReviewEnabled(workspacePath: string | null): boolean {
  const capable = useConnectionStore((s) => s.capabilities?.sourceControlManagement === true)
  const ensure = useSourceControlStore((s) => s.ensure)
  const ready = useSourceControlStore((s) => s.effectiveProvider === 'git' && s.gitReview)
  useEffect(() => {
    ensure(workspacePath, capable)
  }, [ensure, workspacePath, capable])
  return capable && ready
}

export interface ChangesReview {
  readonly review: ThreadGitReview
  readonly source: ChangesSource
  choose(source: ChangesSource): void
  retry(): void
}

export function useChangesReview(
  threadId: string | null,
  workspacePath: string | null,
  roots: readonly string[]
): ChangesReview {
  const enabled = useGitReviewEnabled(workspacePath) && threadId != null && roots.length > 0
  const rootsKey = roots.join('\u0000')
  const stableRoots = useMemo(() => roots, [rootsKey])
  useEffect(
    () => (enabled && threadId ? desktopChangesReview.observe(threadId, stableRoots) : undefined),
    [enabled, threadId, stableRoots]
  )
  const folders = useStore(desktopChangesReview.store, (s) => s.folders)
  const chosen = useStore(desktopChangesReview.store, (s) => (threadId ? s.chosen.get(threadId) : undefined))
  const review = useMemo(
    () => (enabled && threadId ? threadGitReview(folders, threadId, stableRoots) : NO_GIT),
    [enabled, folders, threadId, stableRoots]
  )
  return {
    review,
    source: currentChangesSource(review, chosen),
    choose: (source) => { if (threadId) desktopChangesReview.choose(threadId, source) },
    retry: () => { if (threadId) desktopChangesReview.retry(threadId) }
  }
}

function lastTurnChanges(threadId: string): ChangeTotalsByPath | null {
  if (useThreadStore.getState().activeThreadId !== threadId) return null
  const { turnDiffs, turns } = useConversationStore.getState()
  const rows = latestTurnDiff(turnDiffs, turns)?.files ?? []
  if (rows.length === 0) return null
  const totals = new Map<string, { additions: number; deletions: number }>()
  for (const { diff } of rows) {
    const current = totals.get(diff.filePath) ?? { additions: 0, deletions: 0 }
    totals.set(diff.filePath, { additions: current.additions + diff.additions, deletions: current.deletions + diff.deletions })
  }
  return totals
}

export function watchDesktopChangesEntry(
  threadId: string,
  roots: readonly string[],
  listener: (entry: ChangesEntry) => void
): () => void {
  let observed: { key: string; roots: string[]; release: () => void } | null = null
  let last: ChangesEntry | null = null
  const emit = (): void => {
    const reviewRoots = gitReviewEnabled() ? threadReviewRoots(threadId, roots) : []
    const key = reviewRoots.join('\u0000')
    if ((observed?.key ?? '') !== key) {
      const previous = observed
      observed = reviewRoots.length > 0 ? { key, roots: reviewRoots, release: () => undefined } : null
      if (observed) observed.release = desktopChangesReview.observe(threadId, reviewRoots)
      previous?.release()
    }
    const { folders, chosen } = desktopChangesReview.store.getState()
    const review = observed ? threadGitReview(folders, threadId, observed.roots) : NO_GIT
    const entry = changesEntry(review, currentChangesSource(review, chosen.get(threadId)), lastTurnChanges(threadId))
    if (last && sameChangesEntry(last, entry)) return
    last = entry
    listener(entry)
  }
  const stops = [
    desktopChangesReview.store.subscribe(emit),
    useSourceControlStore.subscribe(emit),
    useConnectionStore.subscribe(emit),
    useThreadStore.subscribe(emit),
    useConversationStore.subscribe(emit)
  ]
  emit()
  return () => {
    stops.forEach((stop) => stop())
    observed?.release()
  }
}

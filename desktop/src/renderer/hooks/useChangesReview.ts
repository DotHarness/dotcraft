import { useEffect, useMemo } from 'react'
import {
  changesEntry,
  changesReviewFor,
  currentChangesSource,
  sameChangesEntry,
  threadGitReview,
  type ChangesEntry,
  type ChangesSource,
  type ThreadGitReview
} from '../stores/changesReview'
import { useConnectionStore } from '../stores/connectionStore'
import { useSourceControlStore } from '../stores/sourceControlStore'
import { desktopWorkflowRunClient } from '../stores/workflowRunStore'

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
  const folders = desktopChangesReview.store((s) => s.folders)
  const chosen = desktopChangesReview.store((s) => (threadId ? s.chosen.get(threadId) : undefined))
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

export function watchDesktopChangesEntry(
  threadId: string,
  roots: readonly string[],
  listener: (entry: ChangesEntry) => void
): () => void {
  let release: (() => void) | null = null
  let observing = false
  let last: ChangesEntry | null = null
  const emit = (): void => {
    const enabled = gitReviewEnabled() && roots.length > 0
    if (enabled && !observing) {
      observing = true
      release = desktopChangesReview.observe(threadId, roots)
    } else if (!enabled && observing) {
      observing = false
      release?.()
      release = null
    }
    const { folders, chosen } = desktopChangesReview.store.getState()
    const review = enabled ? threadGitReview(folders, threadId, roots) : NO_GIT
    const entry = changesEntry(review, currentChangesSource(review, chosen.get(threadId)))
    if (last && sameChangesEntry(last, entry)) return
    last = entry
    listener(entry)
  }
  const stops = [
    desktopChangesReview.store.subscribe(emit),
    useSourceControlStore.subscribe(emit),
    useConnectionStore.subscribe(emit)
  ]
  emit()
  return () => {
    stops.forEach((stop) => stop())
    release?.()
  }
}

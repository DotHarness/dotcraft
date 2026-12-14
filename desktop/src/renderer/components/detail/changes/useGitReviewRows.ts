import { useEffect, useMemo, useRef, useState } from 'react'
import type { SourceControlReviewFile } from '@dotcraft/sdk/contracts'
import { reviewEntryPath, type GitReviewSource, type GitSourceView } from '../../../stores/changesReview'
import { desktopWorkflowRunClient } from '../../../stores/workflowRunStore'
import type { TurnFileChange } from '../../../types/turnDiff'
import type { FileDiff } from '../../../types/toolCall'
import { parseUnifiedDiff } from '../../../utils/unifiedDiff'
import { toWorkspaceRelativePath } from '../../../utils/workspacePaths'

const DIFF_PATHS_PER_REQUEST = 100

interface LoadedDiff {
  readonly file: SourceControlReviewFile
  readonly diff: string | null
  readonly truncated: boolean
}

export type GitRowNote = 'loading' | 'failed'

export interface GitReviewRows {
  readonly rows: TurnFileChange[]
  readonly notes: ReadonlyMap<string, GitRowNote>
}

const NO_ROWS: GitReviewRows = { rows: [], notes: new Map() }

export function useGitReviewRows({
  threadId,
  source,
  view,
  primaryRoot,
  workspacePath,
  expanded
}: {
  threadId: string | null
  source: GitReviewSource | null
  view: GitSourceView | undefined
  primaryRoot: string | undefined
  workspacePath: string
  expanded: ReadonlySet<string>
}): GitReviewRows {
  const [loaded, setLoaded] = useState<ReadonlyMap<string, LoadedDiff>>(() => new Map())
  const requested = useRef(new Map<string, SourceControlReviewFile>())

  useEffect(() => {
    requested.current.clear()
    setLoaded(new Map())
  }, [threadId])

  const entries = useMemo(() => {
    if (!source || !view) return []
    return view.entries.map((entry) => ({
      ...entry,
      key: `git-${source}::${entry.repositoryRoot}::${entry.file.path}`
    }))
  }, [source, view])

  useEffect(() => {
    if (!threadId || !source) return
    const wanted = entries.filter(({ key, file }) =>
      expanded.has(key) && !file.binary && loaded.get(key)?.file !== file && requested.current.get(key) !== file)
    if (wanted.length === 0) return
    const byRoot = new Map<string, typeof wanted>()
    for (const entry of wanted) {
      requested.current.set(entry.key, entry.file)
      byRoot.set(entry.root, [...(byRoot.get(entry.root) ?? []), entry])
    }
    for (const [root, group] of byRoot) {
      for (let start = 0; start < group.length; start += DIFF_PATHS_PER_REQUEST) {
        const chunk = group.slice(start, start + DIFF_PATHS_PER_REQUEST)
        const apply = (diffs: ReadonlyMap<string, { diff: string; truncated: boolean }> | null): void => {
          const current = chunk.filter((entry) => requested.current.get(entry.key) === entry.file)
          if (current.length === 0) return
          for (const entry of current) requested.current.delete(entry.key)
          setLoaded((previous) => {
            const next = new Map(previous)
            for (const entry of current) {
              const result = diffs?.get(entry.file.path)
              next.set(entry.key, { file: entry.file, diff: result ? result.diff : null, truncated: result?.truncated ?? false })
            }
            return next
          })
        }
        desktopWorkflowRunClient.request('sourceControl/review/diff', {
          threadId,
          source,
          paths: chunk.map((entry) => entry.file.path),
          ...(root === primaryRoot ? {} : { root })
        }).then(
          (result) => apply(result.status === 'ok'
            ? new Map((result.files ?? []).map((file) => [file.path, file]))
            : null),
          () => apply(null)
        )
      }
    }
  }, [threadId, source, entries, expanded, loaded, primaryRoot])

  return useMemo(() => {
    if (entries.length === 0) return NO_ROWS
    const notes = new Map<string, GitRowNote>()
    const rows = entries.map((entry): TurnFileChange => {
      const { file, key } = entry
      const cached = loaded.get(key)
      const parsed = cached?.diff ? parseUnifiedDiff(cached.diff, workspacePath)[0]?.diff : undefined
      const diff: FileDiff = {
        ...(parsed ?? { diffHunks: [], status: 'written' }),
        filePath: toWorkspaceRelativePath(workspacePath, reviewEntryPath(entry)),
        additions: file.additions,
        deletions: file.deletions,
        isNewFile: file.kind === 'added' || file.kind === 'untracked'
      }
      if (!file.binary && !cached) notes.set(key, 'loading')
      else if (cached && cached.diff == null) notes.set(key, 'failed')
      return {
        key,
        turnId: `git-${entry.root}`,
        diff,
        patchText: cached?.diff ?? '',
        truncated: file.binary || cached?.truncated === true
      }
    })
    return { rows, notes }
  }, [entries, loaded, workspacePath])
}

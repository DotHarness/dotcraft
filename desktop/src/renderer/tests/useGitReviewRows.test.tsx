import { StrictMode, type ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitSourceView } from '../stores/changesReview'

const request = vi.hoisted(() => vi.fn())
vi.mock('../stores/workflowRunStore', () => ({ desktopWorkflowRunClient: { request } }))

import { useGitReviewRows } from '../components/detail/changes/useGitReviewRows'

const ROOT = 'C:/repo'
const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1 +1 @@',
  '-old',
  '+new',
  ''
].join('\n')

const VIEW: GitSourceView = {
  state: 'ok',
  entries: [{
    root: ROOT,
    repositoryRoot: ROOT,
    file: { path: 'src/a.ts', previousPath: null, kind: 'modified', additions: 1, deletions: 1, binary: false }
  }],
  additions: 1,
  deletions: 1,
  untrackedOmitted: 0,
  baseRef: null,
  message: null
}

const KEY = `git-unstaged::${ROOT}::src/a.ts`

describe('useGitReviewRows', () => {
  it('requests an expanded diff once under StrictMode', async () => {
    request.mockResolvedValue({ status: 'ok', files: [{ path: 'src/a.ts', diff: PATCH, truncated: false }] })
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>
    const expanded = new Set([KEY])

    const { result } = renderHook(() => useGitReviewRows({
      threadId: 'thread-1',
      source: 'unstaged',
      view: VIEW,
      primaryRoot: ROOT,
      workspacePath: ROOT,
      expanded
    }), { wrapper })

    await waitFor(() => expect(result.current.notes.has(KEY)).toBe(false))
    expect(result.current.rows[0]?.patchText).toBe(PATCH)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(request).toHaveBeenCalledTimes(1)
  })
})

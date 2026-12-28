import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToolCallCard } from '../components/conversation/ToolCallCard'
import { TurnCompletionSummary } from '../components/conversation/TurnCompletionSummary'
import { ChangesTab } from '../components/detail/ChangesTab'
import { useUIStore } from '../stores/uiStore'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useTurnDiffActions } from '../hooks/useTurnDiffActions'
import { useConversationStore } from '../stores/conversationStore'
import { loadFileChanges } from '../stores/fileChangeDetails'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import { mergeRestoredTurns } from '../stores/turnItemsHydration'
import { wireItemToConversationItem, wireTurnToConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'
import { coreToolFields } from './testToolPresentation'

const threadId = 'file-details'
const turnId = 'turn'
const createdAt = '2026-10-11T00:00:00Z'
const state = useConversationStore.getState
const rows = () => state().turnDiffs.get(turnId)!.files
const patch = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`

function pair(id: string, full = false, lineMap?: string) {
  const path = id === 'again' ? 'src/a.ts' : `src/${id}.ts`
  const diff = id === 'again' ? patch(path).replace('-old', '-new').replace('+new', '+final') : patch(path)
  const callId = `call-${id}`
  return [
    { id, type: 'toolCall', createdAt, payload: {
      callId, toolName: 'EditFile', ...coreToolFields('EditFile'), arguments: full ? { path, newText: 'new' } : {}
    } },
    { id: `result-${id}`, type: 'toolResult', createdAt, payload: {
      callId, success: true, structuredContent: {
        kind: 'fileChange', writeState: 'applied', ...(!full && { diffDeferred: true }),
        changes: [{ path, kind: 'update', additions: 1, deletions: 1, lineMap, ...(full && { diff }) }]
      }
    } }
  ]
}

function summary() {
  return wireTurnToConversationTurn({
    id: turnId, threadId, status: 'completed', startedAt: createdAt,
    items: [...pair('a'), ...pair('b')], itemsView: 'summary', itemCount: 150
  })
}

const sendRequest = vi.fn()
const applyPatch = vi.fn()
beforeEach(() => {
  sendRequest.mockReset().mockImplementation(async (_method, { callIds }, _timeout, options) => {
    const items = ['a', 'b', 'again'].flatMap(id => pair(id, true))
    const data = items.filter(item => callIds.includes(item.payload.callId)).map(item => ({ turnId, item }))
    const page = { data }
    options.onResponse(page)
    return page
  })
  applyPatch.mockReset().mockResolvedValue({ ok: true })
  installDesktopApiMock({ initialLocale: 'en', appServer: { sendRequest }, git: { applyPatch } })
  openThreadState(threadId)
  useUIStore.setState({ explorerVisible: false, selectedChangeKey: null })
  state().setTurns([summary()])
})
afterEach(() => { act(() => releaseThreadState(threadId)) })

describe('deferred file changes', () => {
  it('renders counts without loading and hydrates only the expanded path without advancing history', async () => {
    state().applyTurnItemsPage(turnId, [], 'keep')
    render(<LocaleProvider loadSettings={false}>
      <TurnCompletionSummary threadId={threadId} turnIds={[turnId]} />
    </LocaleProvider>)
    expect(rows()[0]).toMatchObject({
      truncated: false, diff: { filePath: 'src/a.ts', additions: 1, deletions: 1, diffHunks: [] }
    })
    expect(sendRequest).not.toHaveBeenCalled()
    const toggle = screen.getByRole('button', { expanded: false, name: /a\.ts/ })
    fireEvent.click(toggle)
    await waitFor(() => expect(rows()[0].diff.diffHunks).toHaveLength(1))
    expect(sendRequest.mock.calls[0].slice(0, 2)).toEqual(['thread/items/read', { threadId, turnId, callIds: ['call-a'] }])
    expect(state().turns[0].summary).toEqual({ itemCount: 150, nextCursor: 'keep' })
    expect(state().turns[0].items[0].arguments).toMatchObject({ newText: 'new' })
    expect(rows()[1].diff.deferred).toBeDefined()
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    expect(sendRequest).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed tool read retryable and ignores an unrelated result with the same call ID', async () => {
    sendRequest.mockImplementationOnce(async (_method, _params, _timeout, options) => {
      const [call, result] = pair('a', true)
      options.onResponse({ data: [{ turnId, item: call }, { turnId, item: { ...result, id: 'other' } }] })
    })
    render(<LocaleProvider loadSettings={false}>
      <ToolCallCard threadId={threadId} turnId={turnId} item={state().turns[0].items[0]} />
    </LocaleProvider>)
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    const error = await screen.findByRole('alert')
    expect(state().turns[0].items[0].arguments).toEqual({})
    fireEvent.click(within(error).getByRole('button'))
    await waitFor(() => expect(state().itemDiffs.get('a')?.diffHunks).toHaveLength(1))
    expect(sendRequest).toHaveBeenCalledTimes(2)
  })

  it('loads expanded Review rows even with no unread process items and keeps originals on summary replay', async () => {
    state().setTurns([{ ...summary(), summary: undefined }])
    useUIStore.getState().selectChangeKey(rows()[1].key)
    const view = render(<LocaleProvider loadSettings={false}><ChangesTab workspacePath="" /></LocaleProvider>)
    await waitFor(() => expect(rows()[1].patchText).toBe(patch('src/b.ts')))
    view.unmount()
    expect(sendRequest).toHaveBeenCalledTimes(1)
    expect(sendRequest.mock.calls[0][1].callIds).toEqual(['call-b'])
    const restored = mergeRestoredTurns(state().turns, [summary()])
    expect(restored[0].items[2].arguments).toMatchObject({ path: 'src/b.ts' })
    expect(restored[0].items[3].structuredResult).toMatchObject({ changes: [{ diff: patch('src/b.ts') }] })
    state().setTurns([summary()], { preserveExistingRealtime: true })
    expect(rows()[1].patchText).toBe(patch('src/b.ts'))
    expect(state().turns[0].items[2].arguments).toMatchObject({ path: 'src/b.ts' })
  })

  it('keeps Review open when two edits compose into one file patch', async () => {
    const items = [...pair('a'), ...pair('again')].map(wireItemToConversationItem)
    state().setTurns([{ ...summary(), items }])
    render(<LocaleProvider loadSettings={false}><ChangesTab workspacePath="" /></LocaleProvider>)
    await waitFor(() => expect(rows()[0].diff.diffHunks).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { expanded: false, name: /a\.ts/ }))
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(screen.getByRole('button', { expanded: true, name: /a\.ts/ })).toBeVisible()
  })

  it('shows the net change before opening repeated edits and omits a cancelled change', async () => {
    function repeated(after: number) {
      const items = [
        ...pair('a', false, '@@ -1 +1 @@\n-0\n+1\n'),
        ...pair('again', false, `@@ -1 +1 @@\n-1\n+${after}\n`)
      ].map(wireItemToConversationItem)
      return { ...summary(), items }
    }
    state().setTurns([repeated(0)])
    expect(state().turnDiffs.has(turnId)).toBe(false)
    state().setTurns([repeated(2)])
    expect(rows()).toMatchObject([{
      key: 'turn::src/a.ts', patchText: '',
      diff: { additions: 1, deletions: 1, diffHunks: [], filePath: 'src/a.ts' }
    }])
    expect(sendRequest).not.toHaveBeenCalled()
    await loadFileChanges([rows()[0].diff.deferred!])
    expect(sendRequest.mock.calls[0][1].callIds).toEqual(['call-a', 'call-again'])
    expect(rows()).toMatchObject([{
      key: 'turn::src/a.ts', patchText: expect.stringContaining('-old\n+final'), diff: { additions: 1, deletions: 1 }
    }])
  })

  it('does not start a queued read for a collapsed row and keeps a shared demand alive', async () => {
    let active = true
    const [a, b] = rows().map(row => row.diff.deferred!)
    const loads = [loadFileChanges([a], () => active), loadFileChanges([b], () => active), loadFileChanges([b])]
    active = false
    await Promise.all(loads)
    expect(sendRequest).toHaveBeenCalledTimes(1)
    expect(sendRequest.mock.calls[0][1].callIds).toEqual(['call-b'])
    expect(rows()[0].diff.deferred).toBeDefined()
    expect(rows()[1].diff.diffHunks).toHaveLength(1)
  })

  it('shares a read across summary replay and reuses an original supplied by paging', async () => {
    const load = loadFileChanges(rows().map(row => row.diff.deferred!))
    state().setTurns([summary()])
    state().applyTurnItemsPage(turnId, pair('a', true).map(wireItemToConversationItem), 'next')
    await Promise.all([load, loadFileChanges([rows()[1].diff.deferred!])])
    expect(sendRequest).toHaveBeenCalledTimes(1)
    expect(sendRequest.mock.calls[0][1].callIds).toEqual(['call-b'])
    expect(rows().map(row => row.diff.diffHunks.length)).toEqual([1, 1])
  })

  it('never sends empty patches when detail fails and batches the originals before undo', async () => {
    sendRequest.mockRejectedValueOnce(new Error('offline'))
    const actions = renderHook(() => useTurnDiffActions('/workspace')).result
    expect(await act(() => actions.current.revert([turnId]))).toBe('failed')
    expect(applyPatch).not.toHaveBeenCalled()
    expect(await act(() => actions.current.revert([turnId]))).toBe('reverted')
    expect(sendRequest.mock.calls[1][1].callIds).toEqual(['call-a', 'call-b'])
    expect(applyPatch.mock.calls.map(call => call[1])).toEqual([patch('src/b.ts'), patch('src/a.ts')])
    state().setTurns([summary()])
    expect(rows().map(row => row.diff.status)).toEqual(['reverted', 'reverted'])
    expect(await act(() => actions.current.reapply([turnId]))).toBe('reapplied')
    expect(sendRequest).toHaveBeenCalledTimes(2)
  })

  it('shares pending reads and discards responses after the originating store is released', async () => {
    let resume!: () => void
    sendRequest.mockImplementationOnce(async (_method, _params, _timeout, options) => {
      await new Promise<void>(resolve => { resume = resolve })
      options.onResponse({ data: pair('a', true).map(item => ({ turnId, item })) })
    })
    const target = rows()[0].diff.deferred!
    const loads = [loadFileChanges([target]), loadFileChanges([target])]
    await waitFor(() => expect(sendRequest).toHaveBeenCalledTimes(1))
    releaseThreadState(threadId)
    openThreadState(threadId)
    state().setTurns([summary()])
    resume()
    expect((await Promise.allSettled(loads)).map(result => result.status)).toEqual(['rejected', 'rejected'])
    expect(sendRequest).toHaveBeenCalledTimes(1)
    expect(rows()[0].diff.deferred).toBeDefined()
  })
})

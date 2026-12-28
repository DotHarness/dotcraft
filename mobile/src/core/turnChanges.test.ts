import { describe, expect, it } from 'vitest'
import { emptyHistory, type ChatHistory, type HistoryItem } from './history'
import { createChangesProjector, hasDiffDetails, parseUnifiedDiff, responseChanges, runningTurnChanges, turnChanges } from './turnChanges'

const UPDATE = [
  'diff --git a/src/store.ts b/src/store.ts',
  'index 1111111..2222222 100644',
  '--- a/src/store.ts',
  '+++ b/src/store.ts',
  '@@ -3,4 +3,5 @@ export class Store {',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  '+const c = 4',
  ' const d = 5',
  ' const e = 6',
  '\\ No newline at end of file',
  '@@ -20 +21 @@',
  '-old()',
  '+renewed()',
  '',
].join('\n')

const CREATE = [
  'diff --git a/docs/new file.md b/docs/new file.md',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/docs/new file.md',
  '@@ -0,0 +1,2 @@',
  '+# Title',
  '+--- not a header',
  '',
].join('\n')

function result(turnId: string, id: string, changes: Record<string, unknown>[], diffDeferred = false): HistoryItem {
  return {
    id,
    turnId,
    type: 'toolResult',
    status: 'completed',
    payload: { toolName: 'EditFile', callId: id, structuredContent: { kind: 'fileChange', writeState: 'applied', changes, diffDeferred } },
    createdAt: '2026-10-04T08:00:00Z',
    completedAt: '2026-10-04T08:00:01Z',
    partial: false,
  }
}

function history(items: HistoryItem[], turns: string[], diffs?: Record<string, string>): ChatHistory {
  return { ...emptyHistory(), items, turns: turns.map((id) => ({ id, status: 'completed', error: null })), ...(diffs ? { diffs } : {}) }
}

describe('unified diff parsing', () => {
  it('splits a turn diff into files with their line counts, hunks, and line numbers', () => {
    const [store, created] = parseUnifiedDiff(`${UPDATE}${CREATE}`)
    expect(store).toMatchObject({ path: 'src/store.ts', added: 3, removed: 2, truncated: false })
    expect(store.hunks.map((hunk) => hunk.header)).toEqual(['@@ -3,4 +3,5 @@ export class Store {', '@@ -20 +21 @@'])
    expect(store.hunks[0].lines).toEqual([
      { kind: 'context', text: 'const a = 1', oldLine: 3, newLine: 3 },
      { kind: 'remove', text: 'const b = 2', oldLine: 4, newLine: null },
      { kind: 'add', text: 'const b = 3', oldLine: null, newLine: 4 },
      { kind: 'add', text: 'const c = 4', oldLine: null, newLine: 5 },
      { kind: 'context', text: 'const d = 5', oldLine: 5, newLine: 6 },
      { kind: 'context', text: 'const e = 6', oldLine: 6, newLine: 7 },
    ])
    expect(created).toMatchObject({ path: 'docs/new file.md', added: 2, removed: 0 })
    expect(created.hunks[0].lines.map((line) => line.text)).toEqual(['# Title', '--- not a header'])
  })

  it('decodes quoted names and tolerates Windows line endings', () => {
    const quoted = ['diff --git "a/\\346\\226\\207.txt" "b/\\346\\226\\207.txt"', '--- "a/\\346\\226\\207.txt"', '+++ "b/\\346\\226\\207.txt"', '@@ -1 +1 @@', '-a', '+b', ''].join('\r\n')
    expect(parseUnifiedDiff(quoted)).toMatchObject([{ path: '文.txt', added: 1, removed: 1 }])
  })
})

describe('change projection reuse', () => {
  it('shares results across text updates but refreshes recorded changes and resets its cache', () => {
    const projector = createChangesProjector()
    const file = result('t1', 'r1', [{ path: 'src/store.ts', diff: UPDATE, additions: 3, deletions: 2 }])
    const initial = history([file], ['t1'])
    const changes = projector.project(initial, 't1')
    const text: HistoryItem = { ...file, id: 'text', type: 'reasoningContent', payload: { text: 'Thinking' } }
    const updated = { ...initial, items: [...initial.items, text] }
    expect(projector.project(updated, 't1')).toBe(changes)
    const corrected = { ...updated, items: [result('t1', 'r1', [{ path: 'src/store.ts', additions: 7, deletions: 1 }]), text] }
    expect(projector.project(corrected, 't1')).toMatchObject({ added: 7, removed: 1 })
    const replaced = history([], ['t1'])
    expect(projector.project(replaced, 't1')).toBeNull()
    projector.clear()
    expect(projector.project(initial, 't1')).toEqual(changes)
    expect(projector.project(initial, 't1')).not.toBe(changes)
  })

  it('reuses authoritative diff results despite unrelated recorded changes and falls back when removed', () => {
    const projector = createChangesProjector()
    const initial = history([], ['t1'], { t1: CREATE })
    const changes = projector.project(initial, 't1')
    const recorded = result('t1', 'r1', [{ path: 'src/store.ts', additions: 3, deletions: 2 }])
    const updated = { ...initial, items: [recorded] }
    expect(projector.project(updated, 't1')).toBe(changes)
    const running = { ...updated, turns: [{ id: 't1', status: 'running', error: null }] }
    expect(projector.running(running)).toBe(changes)
    const fallback = { ...running, diffs: { t1: '' } }
    expect(projector.project(fallback, 't1')).toMatchObject({ files: [{ path: 'src/store.ts' }], added: 3, removed: 2 })
    expect(projector.running({ ...fallback, turns: [{ id: 't1', status: 'completed', error: null }] })).toBeNull()
  })
})

describe('turn changes', () => {
  it('keeps a file deferred when other edits to the same path already have hunks', () => {
    const edit = { path: 'src/store.ts', additions: 3, deletions: 2 }
    const loaded = result('t1', 'r1', [{ ...edit, diff: UPDATE }])
    const pending = result('t1', 'r2', [edit], true)
    const first = turnChanges(history([loaded, pending], ['t1']), 't1', null)!
    const second = turnChanges(history([result('t2', 'r1', [{ ...edit, diff: UPDATE }])], ['t2']), 't2', null)!
    const combined = responseChanges([first, second], null)!
    expect(combined.files[0]).toMatchObject({ added: 9, removed: 6, diffDeferred: true, truncated: false })
    expect(combined.files[0].hunks.length).toBeGreaterThan(0)
    expect(second.files[0].diffDeferred).toBe(false)
  })

  it('keeps a new empty file listed but drops its disclosure once the header-only diff loads', () => {
    const file = { path: 'empty.txt', kind: 'add', additions: 0, deletions: 0 }
    const pending = result('t1', 'r1', [file], true)
    const diff = 'diff --git a/empty.txt b/empty.txt\nnew file mode 100644\nindex 0000000..e69de29\n'
    const loaded = result('t1', 'r1', [{ ...file, diff }])
    const row = (item: HistoryItem) => turnChanges(history([item], ['t1']), 't1', null)!.files[0]
    expect(hasDiffDetails(row(pending))).toBe(true)
    expect(hasDiffDetails(row(loaded))).toBe(false)
  })

  it('rebuilds a reopened turn from its recorded file changes, one row per file', () => {
    const items = [
      result('t1', 'r1', [{ path: 'src/store.ts', kind: 'update', diff: UPDATE, additions: 3, deletions: 2 }]),
      result('t1', 'r2', [{ path: 'src/store.ts', kind: 'update', diff: UPDATE, additions: 3, deletions: 2 }]),
      result('t1', 'r3', [{ path: 'D:/Projects/app/big.json', kind: 'update', additions: 900, deletions: 10, truncated: true }]),
    ]
    const changes = turnChanges(history(items, ['t1']), 't1', 'D:\\Projects\\app')
    expect(changes).toMatchObject({ turnId: 't1', added: 906, removed: 14 })
    expect(changes?.files.map((file) => [file.path, file.added, file.removed, file.hunks.length, file.truncated])).toEqual([
      ['src/store.ts', 6, 4, 4, false],
      ['big.json', 900, 10, 0, true],
    ])
  })

  it('keeps files that differ only by case apart unless the computer is Windows', () => {
    const items = [
      result('t1', 'r1', [{ path: 'src/Foo.ts', kind: 'update', additions: 1, deletions: 0 }]),
      result('t1', 'r2', [{ path: 'src/foo.ts', kind: 'update', additions: 2, deletions: 0 }]),
    ]
    const rows = (workspacePath: string) =>
      turnChanges(history(items, ['t1']), 't1', workspacePath)?.files.map((file) => [file.path, file.added])
    expect(rows('/home/me/app')).toEqual([['src/Foo.ts', 1], ['src/foo.ts', 2]])
    expect(rows('D:\\Projects\\app')).toEqual([['src/Foo.ts', 3]])
  })

  it('prefers the live turn diff and falls back to recorded changes when it is empty', () => {
    const items = [result('t1', 'r1', [{ path: 'src/store.ts', kind: 'update', diff: UPDATE, additions: 3, deletions: 2 }])]
    expect(turnChanges(history(items, ['t1'], { t1: CREATE }), 't1', null)?.files.map((file) => file.path)).toEqual(['docs/new file.md'])
    expect(turnChanges(history(items, ['t1'], { t1: '' }), 't1', null)?.files.map((file) => file.path)).toEqual(['src/store.ts'])
  })

  it('summarizes only the running turn, never an earlier finished one', () => {
    const items = [result('t1', 'r1', [{ path: 'a.ts', kind: 'add', diff: CREATE, additions: 2, deletions: 0 }])]
    const running = (diffs?: Record<string, string>): ChatHistory => {
      const base = history(items, ['t1', 't2'], diffs)
      return { ...base, turns: [base.turns[0], { id: 't2', status: 'running', error: null }] }
    }
    expect(runningTurnChanges(running(), null)).toBeNull()
    expect(runningTurnChanges(running({ t2: UPDATE }), null)).toMatchObject({ turnId: 't2', added: 3, removed: 2 })
    expect(runningTurnChanges(history(items, ['t1']), null)).toBeNull()
  })
})

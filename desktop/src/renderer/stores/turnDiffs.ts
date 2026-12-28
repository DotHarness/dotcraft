import type { ConversationItem, ConversationTurn } from '../types/conversation'
import type { DeferredFileChange, FileDiff } from '../types/toolCall'
import type { FileChangeEntry, ThreadFileSummary, TurnDiff, TurnFileChange } from '../types/turnDiff'
import {
  fileChangeEntryToTurnFileChange,
  isDeferredFileChange,
  isFileChangeTruncated,
  parseFileChangeStructuredContent,
  type ParsedFilePatch
} from '../utils/unifiedDiff'
import { isFileWriteKind, resolveToolKind } from '../utils/toolKind'
import { composeFilePatches } from '../utils/composeFilePatches'

const pathKey = (filePath: string): string => filePath.replace(/\\/g, '/')

interface FileChangeCall {
  item: ConversationItem
  change: FileChangeEntry
  deferred?: DeferredFileChange
}

function fileChangeCalls(turn: ConversationTurn): FileChangeCall[] {
  let results: Map<string, ConversationItem> | undefined
  const calls: FileChangeCall[] = []
  for (const item of turn.items) {
    if (item.type !== 'toolCall' || !isFileWriteKind(resolveToolKind(item))) continue
    let structured = item.structuredResult
    if ((structured == null || isDeferredFileChange(structured)) && item.toolCallId) {
      results ??= new Map(
        turn.items
          .filter((candidate) => candidate.type === 'toolResult' && candidate.toolCallId)
          .map((result) => [result.toolCallId!, result] as const)
      )
      structured = results.get(item.toolCallId)?.structuredResult ?? structured
    }
    const content = parseFileChangeStructuredContent(structured)
    const change = content?.changes[0]
    if (!change) continue
    const deferred = content?.diffDeferred && item.toolCallId
      ? { threadId: turn.threadId, turnId: turn.id, itemId: item.id, callId: item.toolCallId }
      : undefined
    calls.push({ item, change, deferred })
  }
  return calls
}

export function deriveItemDiffs(
  turns: readonly ConversationTurn[],
  previous: ReadonlyMap<string, FileDiff>,
  workspacePath?: string
): Map<string, FileDiff> {
  const next = new Map<string, FileDiff>()
  for (const turn of turns) {
    for (const { item, change, deferred } of fileChangeCalls(turn)) {
      const known = previous.get(item.id)
      if (known && (!known.deferred || deferred)) {
        next.set(item.id, known)
        continue
      }
      next.set(item.id, fileChangeEntryToTurnFileChange(change, turn.id, item.id, workspacePath, deferred).diff)
    }
  }
  return next
}

function withStatusOf(row: TurnFileChange, prior: TurnFileChange | undefined): TurnFileChange {
  if (!prior || prior.diff.status === row.diff.status) return row
  return { ...row, diff: { ...row.diff, status: prior.diff.status } }
}

function historyRow(
  turnId: string,
  { item, change, deferred }: FileChangeCall,
  known: FileDiff | undefined,
  prior: TurnFileChange | undefined,
  workspacePath?: string
): TurnFileChange {
  if (!known) return withStatusOf(fileChangeEntryToTurnFileChange(change, turnId, item.id, workspacePath, deferred), prior)
  const patchText = change.diff ?? ''
  if (prior && prior.patchText === patchText && prior.diff.diffHunks === known.diffHunks) return prior
  const row: TurnFileChange = {
    key: `${turnId}::${item.id}`,
    turnId,
    diff: known,
    patchText,
    truncated: isFileChangeTruncated(change, known)
  }
  return withStatusOf(row, prior)
}

/** One composed row for a file edited by several calls, or null to list the calls separately; an empty list when the edits cancel out. */
function composedRows(
  turnId: string,
  calls: readonly FileChangeCall[],
  priorRows: ReadonlyMap<string, TurnFileChange>,
  workspacePath?: string
): TurnFileChange[] | null {
  if (calls.some(({ change }) => change.truncated === true || !change.diff)) return null
  const composed = composeFilePatches(calls.map(({ change }) => change.diff!))
  if (composed == null) return null
  if (composed === '') return []
  const first = calls[0]!.change
  const parsed = fileChangeEntryToTurnFileChange({ ...first, diff: composed, additions: 0, deletions: 0 }, turnId, '', workspacePath)
  const additions = parsed.diff.diffHunks.reduce((sum, hunk) => sum + hunk.lines.filter((line) => line.type === 'add').length, 0)
  const deletions = parsed.diff.diffHunks.reduce((sum, hunk) => sum + hunk.lines.filter((line) => line.type === 'remove').length, 0)
  const key = `${turnId}::${parsed.diff.filePath}`
  const prior = priorRows.get(key)
  if (prior && prior.patchText === composed) return [prior]
  return [withStatusOf({ ...parsed, key, diff: { ...parsed.diff, additions, deletions }, truncated: false }, prior)]
}

function foldTurn(
  turn: ConversationTurn,
  itemDiffs: ReadonlyMap<string, FileDiff>,
  prior: TurnDiff | undefined,
  workspacePath?: string
): TurnDiff | undefined {
  const priorRows = new Map(prior?.files.map((row) => [row.key, row] as const))
  const byPath = new Map<string, FileChangeCall[]>()
  for (const call of fileChangeCalls(turn)) {
    const path = pathKey(call.change.path)
    byPath.set(path, [...(byPath.get(path) ?? []), call])
  }
  const files = [...byPath.values()].flatMap((calls) =>
    (calls.length > 1 ? composedRows(turn.id, calls, priorRows, workspacePath) : null)
      ?? calls.map((call) =>
        historyRow(turn.id, call, itemDiffs.get(call.item.id), priorRows.get(`${turn.id}::${call.item.id}`), workspacePath))
  )
  if (files.length === 0) return undefined
  if (prior && prior.files.length === files.length && files.every((row, index) => row === prior.files[index])) {
    return prior
  }
  return { turnId: turn.id, source: 'history', files }
}

/** Keeps live entries and lists `previous` entries for turns outside `turns` first, so map order stays chronological. */
export function foldHistoryTurnDiffs(
  turns: readonly ConversationTurn[],
  itemDiffs: ReadonlyMap<string, FileDiff>,
  previous: ReadonlyMap<string, TurnDiff>,
  workspacePath?: string
): Map<string, TurnDiff> {
  const turnIds = new Set(turns.map((turn) => turn.id))
  const next = new Map([...previous].filter(([turnId]) => !turnIds.has(turnId)))
  for (const turn of turns) {
    const prior = previous.get(turn.id)
    const entry = prior?.source === 'live' ? prior : foldTurn(turn, itemDiffs, prior, workspacePath)
    if (entry) next.set(turn.id, entry)
  }
  return next
}

export function refreshTurnFileChanges(
  turns: readonly ConversationTurn[],
  turnId: string,
  itemDiffs: Map<string, FileDiff>,
  turnDiffs: ReadonlyMap<string, TurnDiff>,
  workspacePath?: string
): { itemDiffs: Map<string, FileDiff>; turnDiffs: ReadonlyMap<string, TurnDiff> } {
  const turn = turns.find((candidate) => candidate.id === turnId)
  if (!turn) return { itemDiffs, turnDiffs }
  const changed = [...deriveItemDiffs([turn], itemDiffs, workspacePath)].filter(([id, diff]) => itemDiffs.get(id) !== diff)
  if (changed.length === 0) return { itemDiffs, turnDiffs }
  const nextItemDiffs = new Map([...itemDiffs, ...changed])
  const prior = turnDiffs.get(turnId)
  if (prior?.source === 'live') return { itemDiffs: nextItemDiffs, turnDiffs }
  const nextTurnDiffs = new Map(turnDiffs)
  const entry = foldTurn(turn, nextItemDiffs, prior, workspacePath)
  if (entry) nextTurnDiffs.set(turnId, entry)
  else nextTurnDiffs.delete(turnId)
  return { itemDiffs: nextItemDiffs, turnDiffs: nextTurnDiffs }
}

export function applyLiveTurnDiff(
  previous: ReadonlyMap<string, TurnDiff>,
  turns: readonly ConversationTurn[],
  itemDiffs: ReadonlyMap<string, FileDiff>,
  turnId: string,
  parsed: ParsedFilePatch[] | null,
  workspacePath?: string
): Map<string, TurnDiff> {
  const prior = previous.get(turnId)
  if (!parsed || parsed.length === 0) {
    const withoutLive = new Map(previous)
    if (prior?.source === 'live') withoutLive.delete(turnId)
    const turn = turns.find((candidate) => candidate.id === turnId)
    return turn ? foldHistoryTurnDiffs([turn], itemDiffs, withoutLive, workspacePath) : withoutLive
  }
  const priorRows = new Map(prior?.files.map((row) => [row.key, row] as const))
  const files = parsed.map(({ diff, patchText, error }) => {
    const key = `${turnId}::${diff.filePath}`
    return withStatusOf({ key, turnId, diff, patchText, truncated: error === true }, priorRows.get(key))
  })
  return new Map(previous).set(turnId, { turnId, source: 'live', files })
}

export function setTurnFileStatus(
  previous: ReadonlyMap<string, TurnDiff>,
  turnId: string,
  key: string,
  status: FileDiff['status']
): ReadonlyMap<string, TurnDiff> {
  const turn = previous.get(turnId)
  const row = turn?.files.find((file) => file.key === key)
  if (!turn || !row || row.diff.status === status) return previous
  const files = turn.files.map((file) => (file === row ? { ...file, diff: { ...file.diff, status } } : file))
  return new Map(previous).set(turnId, { ...turn, files })
}

function turnDiffsNewestFirst(map: ReadonlyMap<string, TurnDiff>, turns: readonly ConversationTurn[]): TurnDiff[] {
  const position = new Map(turns.map((turn, index) => [turn.id, index] as const))
  return [...map.values()].sort((a, b) => (position.get(b.turnId) ?? -1) - (position.get(a.turnId) ?? -1))
}

export function latestTurnDiff(map: ReadonlyMap<string, TurnDiff>, turns: readonly ConversationTurn[]): TurnDiff | undefined {
  return turnDiffsNewestFirst(map, turns)[0]
}

/** One summary per path. Rows are read in map order, so the status comes from the path's last row in the last turn. */
export function threadFileSummaries(map: ReadonlyMap<string, TurnDiff>): ThreadFileSummary[] {
  const summaries = new Map<string, ThreadFileSummary>()
  for (const turn of map.values()) {
    for (const row of turn.files) {
      const filePath = pathKey(row.diff.filePath)
      const existing = summaries.get(filePath)
      summaries.set(filePath, {
        filePath,
        additions: (existing?.additions ?? 0) + row.diff.additions,
        deletions: (existing?.deletions ?? 0) + row.diff.deletions,
        status: row.diff.status
      })
    }
  }
  return [...summaries.values()]
}

export function writtenFileSummaries(map: ReadonlyMap<string, TurnDiff>): ThreadFileSummary[] {
  return threadFileSummaries(map).filter((file) => file.status === 'written')
}

export function turnPatchTotals(
  rows: readonly TurnFileChange[]
): { additions: number; deletions: number; files: number } {
  return {
    additions: rows.reduce((sum, row) => sum + row.diff.additions, 0),
    deletions: rows.reduce((sum, row) => sum + row.diff.deletions, 0),
    files: new Set(rows.map((row) => pathKey(row.diff.filePath))).size
  }
}

const NO_FILES: TurnFileChange[] = []

export function runningTurnFiles(state: {
  turnStatus: string
  activeTurnId: string | null
  genericApproval: unknown
  turnDiffs: ReadonlyMap<string, TurnDiff>
}): TurnFileChange[] {
  if (state.turnStatus !== 'running' || !state.activeTurnId || state.genericApproval) return NO_FILES
  return state.turnDiffs.get(state.activeTurnId)?.files ?? NO_FILES
}

export function filesForTurns(map: ReadonlyMap<string, TurnDiff>, turnIds: readonly string[]): TurnFileChange[] {
  return turnIds.flatMap((id) => map.get(id)?.files ?? NO_FILES)
}

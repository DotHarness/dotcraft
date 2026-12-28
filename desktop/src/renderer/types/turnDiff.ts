import type { FileDiff } from './toolCall'

export interface FileChangeEntry {
  path: string
  kind: 'add' | 'update'
  diff?: string
  lineMap?: string
  additions: number
  deletions: number
  truncated?: boolean
}

export interface FileChangeStructuredContent {
  kind: 'fileChange'
  diffDeferred?: true
  changes: FileChangeEntry[]
}

export interface TurnFileChange {
  /** `${turnId}::${path}` for live and composed rows, `${turnId}::${itemId}` for a single call's history row. */
  key: string
  turnId: string
  diff: FileDiff
  patchText: string
  truncated: boolean
}

export interface TurnDiff {
  turnId: string
  source: 'live' | 'history'
  files: TurnFileChange[]
}

export interface ThreadFileSummary {
  filePath: string
  additions: number
  deletions: number
  status: FileDiff['status']
}

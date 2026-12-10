import type { FileDiff } from '../../types/toolCall'
import type { TurnFileChange } from '../../types/turnDiff'
import { toWorkspaceRelativePath } from '../../utils/workspacePaths'

export interface TurnArtifact {
  kind: 'markdown' | 'html'
  diff: FileDiff
}

export function createdTurnArtifacts(rows: readonly TurnFileChange[], workspacePath: string): TurnArtifact[] {
  const artifacts = new Map<string, TurnArtifact>()
  for (const { diff } of rows) {
    if (!diff.isNewFile || diff.status !== 'written') continue
    const kind = turnArtifactKind(diff.filePath)
    if (kind) artifacts.set(toWorkspaceRelativePath(workspacePath, diff.filePath), { kind, diff })
  }
  return [...artifacts.values()]
}

function turnArtifactKind(filePath: string): TurnArtifact['kind'] | null {
  const path = filePath.replace(/\\/g, '/').toLowerCase()
  if (/(^|\/)\.craft\/visualizations(?:\/|$)/.test(path)) return null
  if (/[^/]\.(?:md|markdown)$/.test(path)) return 'markdown'
  return /[^/]\.html?$/.test(path) ? 'html' : null
}

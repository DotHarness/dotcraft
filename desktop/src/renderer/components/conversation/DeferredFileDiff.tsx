import { useContext, useEffect, useState } from 'react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { loadFileChanges } from '../../stores/fileChangeDetails'
import { loadTranscriptFileChanges } from '../../stores/subAgentTranscriptStore'
import type { DeferredFileChange, FileDiff } from '../../types/toolCall'
import { toAbsoluteWorkspacePath } from '../../utils/workspacePaths'
import { Button } from '../ui/Button'
import { InlineDiffView } from './InlineDiffView'
import { TranscriptThreadContext, useTranscriptWorkspacePath } from './transcriptDiffs'

export function hasRenderableDiff(diff: FileDiff | undefined): diff is FileDiff {
  return !!diff && (diff.deferred != null || diff.diffHunks.length > 0)
}

export function FileToolDiff({ diff, expanded }: { diff: FileDiff; expanded: boolean }): JSX.Element | null {
  const locale = useLocale()
  const workspacePath = useTranscriptWorkspacePath()
  if (diff.deferred) return expanded ? <DeferredFileDiff target={diff.deferred} /> : null
  return (
    <InlineDiffView
      diff={diff}
      variant="embedded"
      headerMode="compact"
      presentation="conversation-file-tool"
      resolvedPath={workspacePath ? toAbsoluteWorkspacePath(workspacePath, diff.filePath) : diff.filePath}
      locale={locale}
    />
  )
}

export function DeferredFileDiff({ target }: { target: DeferredFileChange }): JSX.Element {
  const t = useT()
  const child = useContext(TranscriptThreadContext)
  const [failed, setFailed] = useState<DeferredFileChange | null>(null)
  useEffect(() => {
    if (failed === target) return
    let active = true
    const load = child ? loadTranscriptFileChanges : loadFileChanges
    void load([target], () => active).catch(() => { if (active) setFailed(target) })
    return () => { active = false }
  }, [child, target, failed])

  if (failed !== target) return <span role="status">{t('changes.reading')}</span>
  return (
    <div role="alert">
      {t('changes.readFailed')}
      <Button variant="ghost" size="toolbar" onClick={() => setFailed(null)}>{t('common.retry')}</Button>
    </div>
  )
}

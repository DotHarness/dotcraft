import { useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import { GIT_REVIEW_SOURCES, type ChangesSource, type ThreadGitReview } from '../../../stores/changesReview'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../../ui/ContextMenu'
import { FileStats } from './FileDiffSection'
import styles from './ChangesSourceMenu.module.css'

export const CHANGES_SOURCE_LABEL_KEYS = {
  'last-turn': 'changes.lastTurn',
  branch: 'changes.source.branch',
  uncommitted: 'changes.source.uncommitted',
  unstaged: 'changes.source.unstaged',
  staged: 'changes.source.staged'
} as const satisfies Record<ChangesSource, string>

export function ChangesSourceMenu({ review, source, label, lastTurnTotals, onSelect }: {
  review: ThreadGitReview
  source: ChangesSource
  label: string
  lastTurnTotals: { additions: number; deletions: number }
  onSelect: (source: ChangesSource) => void
}): JSX.Element {
  const t = useT()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<ContextMenuPosition | null>(null)

  function option(id: ChangesSource, totals: { additions: number; deletions: number } | null): ContextMenuEntry {
    return {
      label: t(CHANGES_SOURCE_LABEL_KEYS[id]),
      selection: 'radio',
      leadingCheck: true,
      checked: id === source,
      detail: totals && (totals.additions > 0 || totals.deletions > 0)
        ? <FileStats additions={totals.additions} deletions={totals.deletions} />
        : undefined,
      onClick: () => onSelect(id)
    }
  }

  const gitOptions = GIT_REVIEW_SOURCES.flatMap((id) => {
    const view = review.sources[id]
    return view ? [option(id, view.state === 'ok' ? view : null)] : []
  })

  function toggle(): void {
    if (position) {
      setPosition(null)
      return
    }
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) setPosition({ x: rect.left, y: rect.bottom + 4 })
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={position !== null}
        aria-label={t('changes.sourceMenu', { source: label })}
        onMouseDown={(event) => { if (position) event.stopPropagation() }}
        onClick={toggle}
      >
        <span>{label}</span>
        <ChevronDown size={13} aria-hidden />
      </button>
      {position && (
        <ContextMenu
          position={position}
          width={220}
          onClose={() => setPosition(null)}
          items={[option('last-turn', lastTurnTotals), { type: 'separator' }, ...gitOptions]}
        />
      )}
    </>
  )
}

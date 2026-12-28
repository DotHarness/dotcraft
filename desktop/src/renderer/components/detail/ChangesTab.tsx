import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Columns2, Folder, FolderOpen, Rows2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useT } from '../../contexts/LocaleContext'
import { useChangesReview } from '../../hooks/useChangesReview'
import type { ChangesSource } from '../../stores/changesReview'
import { useConversationStore } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import { filesForTurns, latestTurnDiff, turnPatchTotals } from '../../stores/turnDiffs'
import { useUIStore, type ChangesDiffMode } from '../../stores/uiStore'
import type { TurnFileChange } from '../../types/turnDiff'
import { threadReviewRoots } from '../../utils/threadRoots'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { ChangesActionsMenu } from './ChangesActionsMenu'
import { ChangesFileList } from './ChangesFileList'
import { orderChangesByTree } from './changes/changesFileTree'
import { JumpToFileButton } from './JumpToFileButton'
import { ExplorerDock } from './ExplorerDock'
import { CHANGES_SOURCE_LABEL_KEYS, ChangesSourceMenu } from './changes/ChangesSourceMenu'
import { FileDiffSection, FileStats } from './changes/FileDiffSection'
import { useGitReviewRows } from './changes/useGitReviewRows'

interface ChangesTabProps {
  workspacePath: string
}

const NO_ROWS: TurnFileChange[] = []

const EMPTY_KEYS = {
  branch: 'changes.empty.branch',
  uncommitted: 'changes.empty.uncommitted',
  unstaged: 'changes.empty.unstaged',
  staged: 'changes.empty.staged'
} as const

export function ChangesTab({ workspacePath }: ChangesTabProps): JSX.Element {
  const t = useT()
  const activeThreadId = useThreadStore((s) => s.activeThreadId)
  const scope = useUIStore((s) => s.responseChangesScope?.threadId === activeThreadId ? s.responseChangesScope : null)
  const turnRows = useConversationStore(useShallow((s) => scope
    ? filesForTurns(s.turnDiffs, scope.turnIds)
    : latestTurnDiff(s.turnDiffs, s.turns)?.files ?? NO_ROWS))
  const lastTurnRows = useConversationStore(useShallow((s) => latestTurnDiff(s.turnDiffs, s.turns)?.files ?? NO_ROWS))
  const lastTurnTotals = useMemo(() => turnPatchTotals(lastTurnRows), [lastTurnRows])
  const activeThread = useThreadStore((s) => s.activeThread)
  const roots = useMemo(
    () => (activeThreadId ? threadReviewRoots(activeThreadId, [workspacePath]) : []),
    [workspacePath, activeThreadId, activeThread]
  )
  const { review, source, choose, retry } = useChangesReview(activeThreadId, workspacePath, roots)
  const gitSource = !scope && source !== 'last-turn' ? source : null
  const gitView = gitSource ? review.sources[gitSource] : undefined
  const remoteWorkspace = useConversationStore((s) => s.remoteWorkspaceActive)
  const selectedKey = useUIStore((s) => s.selectedChangeKey)
  const mode = useUIStore((s) => s.getChangesDiffMode(activeThreadId))
  const setMode = useUIStore((s) => s.setChangesDiffMode)
  const wordWrap = useUIStore((s) => s.changesWordWrap)
  const toggleWordWrap = useUIStore((s) => s.toggleChangesWordWrap)
  const explorerVisible = useUIStore((s) => s.explorerVisible)
  const toggleExplorer = useUIStore((s) => s.toggleExplorer)
  const explorerWidth = useUIStore((s) => s.explorerWidth)
  const selectChangeKey = useUIStore((s) => s.selectChangeKey)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const previousRows = useRef<TurnFileChange[]>([])
  const initialExpansionAppliedRef = useRef(false)
  const appliedSelectedKeyRef = useRef<string | null>(null)
  const sectionRefs = useRef<Map<string, HTMLElement>>(new Map())
  const git = useGitReviewRows({
    threadId: activeThreadId,
    source: gitSource,
    view: gitView,
    primaryRoot: roots[0],
    workspacePath,
    expanded
  })
  const sourceRows = gitSource ? git.rows : turnRows
  const rows = useMemo(() => orderChangesByTree(sourceRows, workspacePath), [sourceRows, workspacePath])
  const totals = useMemo(
    () => gitView ? { additions: gitView.additions, deletions: gitView.deletions } : turnPatchTotals(turnRows),
    [gitView, turnRows]
  )
  const viewKey = scope ? 'response' : source

  const registerSection = useCallback((key: string, node: HTMLElement | null) => {
    if (node) sectionRefs.current.set(key, node)
    else sectionRefs.current.delete(key)
  }, [])

  const handleExplorerDrag = useCallback((delta: number) => {
    const state = useUIStore.getState()
    state.setExplorerWidth(state.explorerWidth - delta)
  }, [])

  useEffect(() => {
    initialExpansionAppliedRef.current = false
    appliedSelectedKeyRef.current = null
    setExpanded(new Set())
  }, [activeThreadId, viewKey])

  useEffect(() => {
    const previous = previousRows.current
    previousRows.current = rows
    if (rows.length === 0) {
      initialExpansionAppliedRef.current = false
      appliedSelectedKeyRef.current = null
      setExpanded((current) => current.size === 0 ? current : new Set())
      return
    }

    // Refs change here, not in the updater, which React may run twice.
    const available = new Set(rows.map((row) => row.key))
    let added: string | undefined
    if (selectedKey && available.has(selectedKey) && appliedSelectedKeyRef.current !== selectedKey) {
      added = selectedKey
      appliedSelectedKeyRef.current = selectedKey
    } else if (!initialExpansionAppliedRef.current) {
      added = rows[0]?.key
    }
    initialExpansionAppliedRef.current = true
    setExpanded((current) => {
      const next = new Set([...current].filter((key) => available.has(key)))
      for (const row of previous) {
        if (!current.has(row.key) || available.has(row.key)) continue
        const replacement = rows.find(candidate =>
          candidate.turnId === row.turnId && candidate.diff.filePath === row.diff.filePath)
        if (replacement) next.add(replacement.key)
      }
      if (added) next.add(added)
      return next.size === current.size && [...next].every((key) => current.has(key)) ? current : next
    })
  }, [rows, selectedKey])

  function toggleRow(key: string): void {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function expandAll(): void {
    setExpanded(new Set(rows.map((row) => row.key)))
  }

  function collapseAll(): void {
    setExpanded(new Set())
  }

  function handleSelectFromExplorer(key: string): void {
    setExpanded((current) => current.has(key) ? current : new Set(current).add(key))
    selectChangeKey(key)
    requestAnimationFrame(() => {
      sectionRefs.current.get(key)?.scrollIntoView({ block: 'start' })
    })
  }

  function selectSource(next: ChangesSource): void {
    if (scope) selectChangeKey(null, null)
    choose(next)
  }

  const label = scope ? t('detailPanel.tabChanges') : t(CHANGES_SOURCE_LABEL_KEYS[source])
  const showTotals = gitView ? gitView.state === 'ok' : rows.length > 0
  let body: ReactNode = null
  if (gitView?.state === 'loading' && rows.length === 0) {
    body = <CenteredNote role="status">{t('changes.reading')}</CenteredNote>
  } else if (gitView?.state === 'error') {
    body = (
      <CenteredNote role="alert">
        <span style={{ color: 'var(--text-secondary)' }}>{t('changes.readFailed')}</span>
        {gitView.message && <span>{gitView.message}</span>}
        <Button size="sm" variant="secondary" onClick={retry}>{t('common.retry')}</Button>
      </CenteredNote>
    )
  } else if (rows.length === 0) {
    body = (
      <CenteredNote>
        {gitSource
          ? t(EMPTY_KEYS[gitSource], { base: gitView?.baseRef ?? '' })
          : t('changes.empty')}
      </CenteredNote>
    )
  }

  if (body && !review.git) {
    return <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>{body}</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div style={summaryHeaderStyle}>
        {review.git
          ? (
              <ChangesSourceMenu
                review={review}
                source={source}
                label={label}
                lastTurnTotals={lastTurnTotals}
                onSelect={selectSource}
              />
            )
          : <span>{label}</span>}
        {showTotals && <FileStats additions={totals.additions} deletions={totals.deletions} />}
        <span style={{ flex: 1 }} />
        {!body && <div style={actionsClusterStyle}>
          <ChangesActionsMenu
            wordWrap={wordWrap}
            onToggleWordWrap={toggleWordWrap}
            onExpandAll={expandAll}
            onCollapseAll={collapseAll}
          />
          {!remoteWorkspace && <JumpToFileButton />}
          <DiffModeToggle
            mode={mode}
            onChange={(next) => setMode(activeThreadId, next)}
          />
          <IconButton
            size={28}
            label={explorerVisible ? t('viewer.closeExplorer') : t('viewer.openExplorer')}
            tooltipLabel={explorerVisible ? t('viewer.closeExplorer') : t('viewer.openExplorer')}
            tooltipPlacement="bottom"
            aria-pressed={explorerVisible}
            active={explorerVisible}
            activeTone="neutral"
            onClick={toggleExplorer}
            icon={explorerVisible
              ? <FolderOpen size={16} aria-hidden style={{ display: 'block' }} />
              : <Folder size={16} aria-hidden style={{ display: 'block' }} />}
          />
        </div>}
      </div>

      {body ?? <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
        <div
          className="dc-scrollbar-stable"
          style={{
            flex: '1 1 0',
            minWidth: 160,
            overflow: 'auto',
            padding: '4px 0 12px'
          }}
        >
          {rows.map((row) => (
            <FileDiffSection
              key={row.key}
              row={row}
              workspacePath={workspacePath}
              mode={mode}
              wordWrap={wordWrap}
              expanded={expanded.has(row.key)}
              note={noteText(git.notes.get(row.key))}
              registerSection={registerSection}
              onToggle={() => toggleRow(row.key)}
            />
          ))}
          {gitView && gitView.untrackedOmitted > 0 && (
            <p style={omittedStyle}>
              {t('changes.untrackedOmitted', { count: gitView.untrackedOmitted.toLocaleString() })}
            </p>
          )}
        </div>

        {explorerVisible && (
          <ExplorerDock width={explorerWidth} onDrag={handleExplorerDrag}>
            <ChangesFileList
              key={viewKey}
              changes={rows}
              workspacePath={workspacePath}
              selectedKey={selectedKey}
              onSelect={handleSelectFromExplorer}
            />
          </ExplorerDock>
        )}
      </div>}
    </div>
  )

  function noteText(note: 'loading' | 'failed' | undefined): string | undefined {
    if (note === 'loading') return t('changes.diffLoading')
    if (note === 'failed') return t('changes.diffFailed')
    return undefined
  }
}

function CenteredNote({ children, role }: { children: ReactNode; role?: 'status' | 'alert' }): JSX.Element {
  return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
      <div role={role} style={centeredNoteStyle}>{children}</div>
    </div>
  )
}

/**
 * A single borderless button that toggles between unified and split diff. The
 * icon advertises the *other* mode (what a click switches to), matching its
 * tooltip — so the control reads as one action, not a two-state segmented pair.
 */
function DiffModeToggle({
  mode,
  onChange
}: {
  mode: ChangesDiffMode
  onChange: (mode: ChangesDiffMode) => void
}): JSX.Element {
  const t = useT()
  const next: ChangesDiffMode = mode === 'inline' ? 'split' : 'inline'
  const label = next === 'split' ? t('diffViewer.splitMode') : t('diffViewer.inlineMode')
  return (
    <IconButton
      size={28}
      label={label}
      tooltipLabel={label}
      tooltipPlacement="bottom"
      onClick={() => onChange(next)}
      icon={next === 'split'
        ? <Columns2 size={16} aria-hidden style={{ display: 'block' }} />
        : <Rows2 size={16} aria-hidden style={{ display: 'block' }} />}
    />
  )
}

const summaryHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  height: '38px',
  boxSizing: 'border-box',
  padding: '0 8px 0 12px',
  borderBottom: '1px solid var(--glass-border)',
  flexShrink: 0,
  fontSize: '12px',
  color: 'var(--text-secondary)'
}

const centeredNoteStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: '6px',
  textAlign: 'center',
  color: 'var(--text-dimmed)',
  fontSize: '13px',
  lineHeight: 1.7,
  whiteSpace: 'pre-line'
}

const omittedStyle: CSSProperties = {
  margin: '8px 12px 0',
  color: 'var(--text-dimmed)',
  fontSize: '12px'
}

const actionsClusterStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '4px',
  flexShrink: 0
}

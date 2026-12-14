/**
 * Unlike `WorkspaceExplorer` this lists only the files in the current diff, not the
 * whole tree. Clicking a row expands and scrolls that file's diff section into view.
 */
import { useMemo, useState, type CSSProperties } from 'react'
import { Search } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { Input } from '../ui/Input'
import { FileTypeIcon } from '../ui/FileTypeIcon'
import { ActionTooltip } from '../ui/ActionTooltip'
import { DisclosureChevron } from '../ui/DisclosureChevron'
import { ReferencePathContextMenu } from '../conversation/ReferencePathContextMenu'
import type { ContextMenuPosition } from '../ui/ContextMenu'
import type { TurnFileChange } from '../../types/turnDiff'
import { buildChangeTree, changeDisplayPath, type ChangeTreeNode } from './changes/changesFileTree'

interface ChangesFileListProps {
  changes: TurnFileChange[]
  workspacePath: string
  selectedKey: string | null
  onSelect: (key: string) => void
}

export function ChangesFileList({
  changes,
  workspacePath,
  selectedKey,
  onSelect
}: ChangesFileListProps): JSX.Element {
  const t = useT()
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [contextMenu, setContextMenu] = useState<{ position: ContextMenuPosition; targetPath: string } | null>(null)

  const q = filter.trim().toLowerCase()
  const tree = useMemo(() => {
    const visible = q
      ? changes.filter((change) => changeDisplayPath(change.diff.filePath, workspacePath).toLowerCase().includes(q))
      : changes
    return buildChangeTree(visible, workspacePath)
  }, [changes, q, workspacePath])

  function toggleFolder(path: string): void {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function renderNodes(nodes: ChangeTreeNode[], depth: number): JSX.Element[] {
    return nodes.map((node) => {
      if (node.kind === 'folder') {
        const open = q !== '' || !collapsed.has(node.path)
        return (
          <div key={`folder:${node.path}`} role="none">
            <div
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={open}
              className="dc-dir-tree-row"
              onClick={() => toggleFolder(node.path)}
              style={{ ...rowStyle, paddingLeft: 8 + depth * 14 }}
            >
              <span style={chevronSlotStyle}><DisclosureChevron expanded={open} /></span>
              <FileTypeIcon path={node.label} size={15} dir expanded={open} />
              <span style={rowLabelStyle}>{node.label}</span>
            </div>
            {open && <div role="group">{renderNodes(node.children, depth + 1)}</div>}
          </div>
        )
      }
      const { change } = node
      const isReverted = change.diff.status === 'reverted'
      const selected = selectedKey === change.key
      return (
        <ActionTooltip key={change.key} label={node.path} wrapperStyle={{ display: 'block', minWidth: 0 }}>
          <div
            role="treeitem"
            aria-level={depth + 1}
            aria-selected={selected}
            className="dc-dir-tree-row dc-changes-tree-file"
            onClick={() => onSelect(change.key)}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              setContextMenu({ position: { x: event.clientX, y: event.clientY }, targetPath: resolveAbsolutePath(change.diff.filePath, workspacePath) })
            }}
            style={{ ...rowStyle, paddingLeft: 8 + depth * 14 }}
          >
            <span style={chevronSlotStyle} />
            <FileTypeIcon path={node.label} size={15} />
            <span style={{ ...rowLabelStyle, flex: 1, color: isReverted ? 'var(--text-dimmed)' : 'var(--text-primary)' }}>
              {node.label}
            </span>
            <RowStats additions={change.diff.additions} deletions={change.diff.deletions} dim={isReverted} />
          </div>
        </ActionTooltip>
      )
    })
  }

  return (
    <div style={panelStyle}>
      <div style={toolbarStyle}>
        <div style={searchWrapStyle}>
          <Search size={13} aria-hidden style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
          <Input
            bare
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('viewer.explorerFilter')}
            aria-label={t('viewer.explorerFilter')}
            style={searchInputStyle}
          />
        </div>
      </div>

      <div className="dc-scrollbar-stable dc-changes-tree" role="tree" aria-label={t('changes.fileListTitle')} style={listStyle}>
        {tree.length === 0
          ? <div style={placeholderStyle}>{t('viewer.explorerNoMatch')}</div>
          : renderNodes(tree, 0)}
      </div>

      {contextMenu && (
        <ReferencePathContextMenu
          position={contextMenu.position}
          targetPath={contextMenu.targetPath}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  )
}

function RowStats({ additions, deletions, dim }: { additions: number; deletions: number; dim: boolean }): JSX.Element {
  return (
    <span style={statsStyle}>
      {additions > 0 && <span style={{ color: dim ? 'var(--text-dimmed)' : 'var(--success)' }}>+{additions}</span>}
      {deletions > 0 && <span style={{ color: dim ? 'var(--text-dimmed)' : 'var(--error)' }}>-{deletions}</span>}
    </span>
  )
}

function resolveAbsolutePath(filePath: string, workspacePath: string): string {
  if (isAbsolutePath(filePath) || !workspacePath) return filePath
  const separator = workspacePath.includes('\\') ? '\\' : '/'
  return `${workspacePath.replace(/[\\/]$/, '')}${separator}${filePath.replace(/^[\\/]/, '')}`
}

function isAbsolutePath(filePath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('/') || filePath.startsWith('\\\\')
}

const panelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  minWidth: 0,
  background: 'transparent'
}

const toolbarStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  height: '38px',
  flexShrink: 0,
  padding: '0 6px 0 8px',
  boxSizing: 'border-box',
  borderBottom: '1px solid var(--glass-border)'
}

const searchWrapStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  flex: 1,
  minWidth: 0,
  height: '26px',
  padding: '0 8px',
  borderRadius: '6px',
  border: '1px solid var(--border-default)',
  background: 'var(--bg-primary)'
}

const searchInputStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  border: 'none',
  outline: 'none',
  background: 'transparent',
  color: 'var(--text-primary)',
  fontSize: '12px'
}

const listStyle: CSSProperties = {
  flex: 1,
  overflowY: 'auto',
  overflowX: 'hidden',
  padding: '4px 0'
}

const rowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '5px',
  height: '24px',
  paddingRight: '8px',
  cursor: 'var(--cursor-interaction)',
  fontSize: '13px',
  color: 'var(--text-primary)',
  userSelect: 'none'
}

const chevronSlotStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '14px',
  flexShrink: 0,
  color: 'var(--text-secondary)'
}

const rowLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap'
}

const statsStyle: CSSProperties = {
  display: 'inline-flex',
  gap: '6px',
  flexShrink: 0,
  fontFamily: 'var(--font-mono)',
  fontSize: '11px'
}

const placeholderStyle: CSSProperties = {
  padding: '6px 10px',
  fontSize: '12px',
  color: 'var(--text-secondary)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis'
}

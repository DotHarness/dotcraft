/**
 * Header bar shown above file viewers. Browser and terminal tabs keep their own
 * chrome and never render this header.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { ChevronRight, Code2, Eye, Folder, FolderOpen, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useUIStore } from '../../stores/uiStore'
import { useConversationStore } from '../../stores/conversationStore'
import { OpenTargetButton } from '../conversation/OpenTargetButton'
import { ActionTooltip } from '../ui/ActionTooltip'
import { ViewerActionsMenu } from './ViewerActionsMenu'
import pill from '../ui/HeaderPill.module.css'
import { IconButton } from '../ui/IconButton'
import type { FileEditorMode } from '../../stores/fileEditorStore'
import { PathCrumbMenu } from './PathCrumbMenu'

interface ViewerHeaderProps {
  absolutePath: string
  relativePath: string
  /** Whether the active viewer is the text editor (enables word-wrap toggle). */
  isText: boolean
  wordWrap: boolean
  onToggleWordWrap: () => void
  markdownMode?: FileEditorMode
  onToggleMarkdownMode?: () => void
  slideSidebar?: { visible: boolean; onToggle: () => void }
  slotRef: (slot: HTMLElement | null) => void
}

export function ViewerHeaderBar({ slotRef, leading, children }: {
  slotRef: (slot: HTMLElement | null) => void
  leading: ReactNode
  children?: ReactNode
}): JSX.Element {
  const t = useT()
  const explorerVisible = useUIStore((s) => s.explorerVisible)
  const toggleExplorer = useUIStore((s) => s.toggleExplorer)
  return (
    <div style={headerStyle}>
      {leading}
      <div style={actionsStyle}>
        <div ref={slotRef} style={{ display: 'contents' }} />
        {children}
        <IconButton
          size={28}
          radius={14}
          className={pill.pill}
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
      </div>
    </div>
  )
}

function PathPill({ navRef, children }: { navRef?: Ref<HTMLElement>; children: ReactNode }): JSX.Element {
  const t = useT()
  return (
    <nav ref={navRef} aria-label={t('viewer.filePath')} className={pill.group} style={crumbsScrollStyle}>{children}</nav>
  )
}

export function FilesTabHeader({ slotRef }: { slotRef: (slot: HTMLElement | null) => void }): JSX.Element {
  const drive = useConversationStore((s) => /^[a-z]:/i.exec(s.workspacePath)?.[0].toUpperCase())
  return (
    <ViewerHeaderBar
      slotRef={slotRef}
      leading={<PathPill><span className="dc-path-crumb" data-current>{drive ?? '/'}</span></PathPill>}
    />
  )
}

/** Splits a relativePath into ordered segments + the forward-slashed abs prefix. */
function breadcrumbSegments(absolutePath: string, relativePath: string): {
  segments: string[]
  /** Forward-slashed workspace root (ends with `/`). */
  rootFwd: string
} {
  const absFwd = absolutePath.replace(/\\/g, '/')
  const rel = relativePath.replace(/\\/g, '/')
  const segments = rel.split('/').filter(Boolean)
  const rootFwd = absFwd.endsWith(rel) ? absFwd.slice(0, absFwd.length - rel.length) : ''
  return { segments, rootFwd }
}

export function ViewerHeader({
  absolutePath,
  relativePath,
  isText,
  wordWrap,
  onToggleWordWrap,
  markdownMode,
  onToggleMarkdownMode,
  slideSidebar,
  slotRef
}: ViewerHeaderProps): JSX.Element {
  const t = useT()
  const projectRoot = useConversationStore((s) => s.workspacePath)
  const remote = useConversationStore((s) => s.remoteWorkspaceActive)
  const crumbsRef = useRef<HTMLElement>(null)
  const [openCrumb, setOpenCrumb] = useState<{ index: number; anchor: HTMLButtonElement } | null>(null)

  const { segments, rootFwd } = breadcrumbSegments(absolutePath, relativePath)
  const segmentPath = (count: number): string => rootFwd + segments.slice(0, count).join('/')

  const closeCrumb = useCallback((): void => { setOpenCrumb(null) }, [])

  useEffect(() => { setOpenCrumb(null) }, [absolutePath])

  // Keep the filename (end of the trail) visible by default.
  useEffect(() => {
    const el = crumbsRef.current
    if (!el) return
    const observer = new ResizeObserver(() => { el.scrollLeft = el.scrollWidth })
    observer.observe(el)
    return () => observer.disconnect()
  }, [relativePath])

  const path = (
    <>
      <PathPill navRef={crumbsRef}>
        {segments.map((segment, index) => {
          const isLast = index === segments.length - 1
          const open = openCrumb?.index === index
          const crumb = rootFwd
            ? (
              <button
                type="button"
                className="dc-path-crumb"
                data-current={isLast || undefined}
                aria-haspopup="tree"
                aria-expanded={open}
                onClick={(event) => {
                  const anchor = event.currentTarget
                  setOpenCrumb(open ? null : { index, anchor })
                }}
              >
                {segment}
              </button>
            )
            : <span className="dc-path-crumb" data-current={isLast || undefined}>{segment}</span>
          return (
            <span key={index} style={crumbGroupStyle}>
              {isLast ? <ActionTooltip label={relativePath}>{crumb}</ActionTooltip> : crumb}
              {!isLast && (
                <ChevronRight size={13} aria-hidden style={{ color: 'var(--text-tertiary, var(--text-secondary))', flexShrink: 0, opacity: 0.7 }} />
              )}
            </span>
          )
        })}
      </PathPill>

      {openCrumb && (
        <PathCrumbMenu
          key={openCrumb.index}
          anchor={openCrumb.anchor}
          directoryPath={segmentPath(openCrumb.index).replace(/\/$/, '') || rootFwd}
          rootPath={rootFwd.replace(/\/$/, '')}
          activePath={segmentPath(openCrumb.index + 1)}
          expandActive={openCrumb.index < segments.length - 1}
          onClose={closeCrumb}
        />
      )}
    </>
  )

  return (
    <ViewerHeaderBar slotRef={slotRef} leading={path}>
      <ViewerActionsMenu
        absolutePath={absolutePath}
        isText={isText}
        wordWrap={wordWrap}
        onToggleWordWrap={onToggleWordWrap}
      />

      {markdownMode && onToggleMarkdownMode && (
        <IconButton
          size={28}
          radius={14}
          className={pill.pill}
          label={markdownMode === 'preview' ? t('viewer.viewSource') : t('viewer.viewPreview')}
          tooltipLabel={markdownMode === 'preview' ? t('viewer.viewSource') : t('viewer.viewPreview')}
          tooltipPlacement="bottom"
          onClick={onToggleMarkdownMode}
          icon={markdownMode === 'preview'
            ? <Code2 size={16} aria-hidden style={{ display: 'block' }} />
            : <Eye size={16} aria-hidden style={{ display: 'block' }} />}
        />
      )}

      {slideSidebar && (
        <IconButton
          size={28}
          radius={14}
          className={pill.pill}
          label={slideSidebar.visible ? t('viewer.slides.hideSidebar') : t('viewer.slides.showSidebar')}
          tooltipLabel={slideSidebar.visible ? t('viewer.slides.hideSidebar') : t('viewer.slides.showSidebar')}
          tooltipPlacement="bottom"
          onClick={slideSidebar.onToggle}
          icon={slideSidebar.visible
            ? <PanelLeftClose size={16} aria-hidden style={{ display: 'block' }} />
            : <PanelLeftOpen size={16} aria-hidden style={{ display: 'block' }} />}
        />
      )}

      {!remote && (
        <div className={pill.group}>
          <OpenTargetButton
            targetPath={absolutePath}
            projectRoot={projectRoot}
            rememberChoice
            tooltipLabel={t('detailPanel.openFileTitle', { path: relativePath })}
            menuAriaLabel={t('detailPanel.openFileMenuAria')}
            showPrimaryLabel
            variant="ghost"
          />
        </div>
      )}
    </ViewerHeaderBar>
  )
}

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  height: '38px',
  flexShrink: 0,
  padding: '0 8px',
  boxSizing: 'border-box',
  borderBottom: '1px solid var(--glass-border)'
}

const crumbsScrollStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '2px',
  height: '28px',
  padding: '0 8px',
  boxSizing: 'border-box',
  minWidth: 0,
  overflowX: 'auto',
  overflowY: 'hidden',
  scrollbarWidth: 'none',
  whiteSpace: 'nowrap',
  fontSize: '12px'
}

const crumbGroupStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '2px',
  flexShrink: 0
}

const actionsStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  marginLeft: 'auto',
  flexShrink: 0
}

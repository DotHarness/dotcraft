import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useUIStore } from '../../stores/uiStore'
import { AlertTriangle, FolderOpen } from 'lucide-react'
import { ImageTabHeader } from './ImageTabHeader'
import { FilesTabHeader, ViewerHeader } from './ViewerHeader'
import { WorkspaceExplorer } from './WorkspaceExplorer'
import { ExplorerDock } from './ExplorerDock'
import { SideChatTab } from '../sideChat/SideChatTab'
import { AutomationViewerTab } from '../automations/AutomationViewerTab'
import { useFileEditorStore } from '../../stores/fileEditorStore'
import { isMarkdownPath, previewUnavailableReason } from './viewers/filePreview'
import { FileViewer } from './viewers/FileViewer'
import { ImageContentViewer } from './viewers/ImageContentViewer'
import { ViewerHeaderSlotContext } from './viewers/ImageZoomPill'
import { useFileViewerRestore } from '../../hooks/useFileViewerRestore'
import { isHtmlFilePath } from '../../utils/viewerUrlAddress'

const LazyBrowserViewerTab = lazy(() =>
  import('./viewers/BrowserViewerTab').then((m) => ({ default: m.BrowserViewerTab }))
)
const LazyTerminalViewerTab = lazy(() =>
  import('./viewers/TerminalViewerTab').then((m) => ({ default: m.TerminalViewerTab }))
)
const LazyWorkflowViewerTab = lazy(() =>
  import('./viewers/WorkflowViewerTab').then((m) => ({ default: m.WorkflowViewerTab }))
)
interface ViewerTabProps {
  tabId: string
}

export function ViewerTab({ tabId }: ViewerTabProps): JSX.Element {
  const t = useT()
  const currentThreadId = useDetailPanelStore((s) => s.currentThreadId)
  const tab = useDetailPanelStore((s) => {
    if (!currentThreadId) return null
    return s.getThreadState(currentThreadId).tabs.find((t) => t.id === tabId) ?? null
  })
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const remoteWorkspace = useConversationStore((s) => s.remoteWorkspaceActive)
  const restoringFile = useFileViewerRestore(tab)
  const setWordWrap = useDetailPanelStore((s) => s.setWordWrap)
  const explorerVisible = useUIStore((s) => s.explorerVisible)
  const explorerWidth = useUIStore((s) => s.explorerWidth)
  const slideSidebarVisible = useUIStore((s) => s.slideSidebarVisible)
  const toggleSlideSidebar = useUIStore((s) => s.toggleSlideSidebar)
  const editorSession = useFileEditorStore((s) => s.sessions.get(tabId))
  const switchEditorMode = useFileEditorStore((s) => s.switchMode)

  const handleExplorerDrag = useCallback((delta: number) => {
    const state = useUIStore.getState()
    state.setExplorerWidth(state.explorerWidth - delta)
  }, [])

  if (!tab || tab.kind === 'newTab') {
    return <CenteredNotice message={t('viewer.missingFile')} />
  }

  if (tab.errorMessage && tab.kind !== 'browser') {
    return <CenteredNotice message={tab.errorMessage} />
  }

  const suspenseFallback = (
    <div style={{ padding: '24px', color: 'var(--text-secondary)', fontSize: '13px' }}>
      {t('quickOpen.loading')}
    </div>
  )

  if (restoringFile) return suspenseFallback
  if (tab.kind === 'sideChat') return <SideChatTab tabId={tab.id} />
  if (tab.kind === 'automation') return <AutomationViewerTab tabId={tab.id} />

  if (tab.kind === 'browser' || tab.kind === 'terminal' || tab.kind === 'workflow') {
    return (
      <div style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <Suspense fallback={suspenseFallback}>
          {tab.kind === 'browser'
            ? <LazyBrowserViewerTab tabId={tab.id} />
            : tab.kind === 'terminal'
              ? <LazyTerminalViewerTab tabId={tab.id} />
              : <LazyWorkflowViewerTab tabId={tab.id} />}
        </Suspense>
      </div>
    )
  }

  const withExplorer = (header: ReactNode, content: ReactNode): JSX.Element => (
    <div style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {header}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row' }}>
        <div style={{ flex: '1 1 0', minWidth: 160, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <ViewerHeaderSlotContext.Provider value={headerSlot}>{content}</ViewerHeaderSlotContext.Provider>
        </div>
        {explorerVisible && (
          <ExplorerDock width={explorerWidth} onDrag={handleExplorerDrag}>
            <WorkspaceExplorer />
          </ExplorerDock>
        )}
      </div>
    </div>
  )

  if (tab.kind === 'files') {
    return withExplorer(
      <FilesTabHeader slotRef={setHeaderSlot} />,
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--text-secondary)', textAlign: 'center', padding: 24 }}>
        <FolderOpen size={28} strokeWidth={1.5} aria-hidden style={{ opacity: 0.72 }} />
        <strong style={{ color: 'var(--text-primary)', fontSize: 14, fontWeight: 600 }}>{t('quickOpen.title')}</strong>
        <span style={{ fontSize: 12 }}>{t('viewer.openFileHint')}</span>
      </div>
    )
  }

  if (tab.kind === 'image') {
    return withExplorer(
      <ImageTabHeader image={tab.image} label={tab.label} threadId={currentThreadId!} slotRef={setHeaderSlot} />,
      <ImageContentViewer key={tab.id} image={tab.image} remoteWorkspace={remoteWorkspace} />
    )
  }

  const markdown = isMarkdownPath(tab.absolutePath)
  const html = tab.contentClass === 'text' && !remoteWorkspace && isHtmlFilePath(tab.absolutePath)
  const previewMode = markdown || html ? (editorSession?.mode ?? 'preview') : undefined
  const isPlainText = tab.contentClass === 'text' && !markdown && previewMode !== 'preview'
  const wordWrap = tab.wordWrap !== false

  return withExplorer(
    <ViewerHeader
      slotRef={setHeaderSlot}
      absolutePath={tab.absolutePath}
      relativePath={tab.relativePath}
      isText={isPlainText}
      wordWrap={wordWrap}
      onToggleWordWrap={() => {
        if (currentThreadId) setWordWrap(currentThreadId, tab.id, !wordWrap)
      }}
      previewMode={previewMode}
      onTogglePreviewMode={previewMode && (() => { void switchEditorMode(tab.id, previewMode === 'preview' ? 'source' : 'preview') })}
      slideSidebar={tab.contentClass === 'presentation' && !previewUnavailableReason(tab.contentClass, tab.sizeBytes)
        ? { visible: slideSidebarVisible, onToggle: toggleSlideSidebar }
        : undefined}
    />,
    <FileViewer
      absolutePath={tab.absolutePath}
      relativePath={tab.relativePath}
      tabId={tab.id}
      sizeBytes={tab.sizeBytes}
      contentClass={tab.contentClass}
      html={html}
      wordWrap={wordWrap}
      navigationHint={tab.navigationHint}
      navigationRevision={tab.navigationRevision}
    />
  )
}

function CenteredNotice({ message }: { message: string }): JSX.Element {
  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100%',
      gap: '12px',
      color: 'var(--text-secondary)',
      fontSize: '13px',
      padding: '24px',
      textAlign: 'center'
    }}>
      <AlertTriangle size={24} strokeWidth={1.5} aria-hidden style={{ opacity: 0.5 }} />
      {message}
    </div>
  )
}

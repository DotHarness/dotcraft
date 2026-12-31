import { useEffect, useMemo, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { Code2, Eye, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { FileViewerTab } from '../../../shared/viewer/types'
import { useT } from '../../contexts/LocaleContext'
import type { PreviewFile } from '../../stores/conductorPreviewStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useFileEditorStore } from '../../stores/fileEditorStore'
import { useSideChatStore, type SideChat } from '../../stores/sideChatStore'
import { useUIStore } from '../../stores/uiStore'
import type { ConversationTurn } from '../../types/conversation'
import { prepareFileViewer } from '../../utils/fileViewer'
import { OpenTargetButton } from '../conversation/OpenTargetButton'
import { isMarkdownPath, previewUnavailableReason } from '../detail/viewers/filePreview'
import { FileViewer } from '../detail/viewers/FileViewer'
import { ViewerHeaderSlotContext } from '../detail/viewers/ImageZoomPill'
import { UnavailableNotice } from '../detail/viewers/UnavailableNotice'
import { ViewerChatContext, type ViewerChat } from '../detail/viewers/viewerChat'
import { IconButton } from '../ui/IconButton'
import { Spinner } from '../ui/Spinner'
import styles from './ConductorPreviewDialog.module.css'

const NO_TURNS: ConversationTurn[] = []

type PreparedFile = Pick<FileViewerTab, 'absolutePath' | 'contentClass' | 'sizeBytes'>

function usePreparedFile(path: string): { file: PreparedFile | null; failed: boolean; retry: () => void } {
  const [state, setState] = useState<{ file: PreparedFile | null; failed: boolean }>({ file: null, failed: false })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let disposed = false
    setState({ file: null, failed: false })
    prepareFileViewer(path, useDetailPanelStore.getState().getCurrentPanel().browserWorkspacePath).then(
      (file) => { if (!disposed) setState({ file, failed: false }) },
      () => { if (!disposed) setState({ file: null, failed: true }) }
    )
    return () => { disposed = true }
  }, [attempt, path])
  return { ...state, retry: () => setAttempt((value) => value + 1) }
}

export function PreviewFileContent({ page, revision, tabId, relativePath, workspacePath, side, actions }: {
  page: PreviewFile
  revision: number
  tabId: string
  relativePath: string
  workspacePath: string
  side: SideChat | undefined
  actions: HTMLElement | null
}): JSX.Element {
  const t = useT()
  const { file, failed, retry } = usePreparedFile(page.path)
  const mode = useFileEditorStore((state) => state.sessions.get(tabId)?.mode ?? 'preview')
  const slideSidebar = useUIStore((state) => state.slideSidebarVisible)
  const [revealed, setRevealed] = useState(0)

  const chatKey = side?.key ?? null
  const turns = side?.turns ?? NO_TURNS
  const viewerChat = useMemo<ViewerChat>(() => ({
    threadId: chatKey,
    workspacePath,
    turns,
    reveal: page.reveal && revealed !== revision ? { ...page.reveal, revision } : null,
    onRevealed: setRevealed,
    focusComposer: () => { if (chatKey) useSideChatStore.getState().requestFocus(chatKey) }
  }), [chatKey, page.reveal, revealed, revision, turns, workspacePath])

  const shown = file && !previewUnavailableReason(file.contentClass, file.sizeBytes) ? file : null
  const toggle = (label: string, icon: JSX.Element, onClick: () => void): JSX.Element => (
    <IconButton size={30} label={label} tooltipLabel={label} tooltipPlacement="bottom" icon={icon} onClick={onClick} />
  )
  return (
    <ViewerChatContext.Provider value={viewerChat}>
      {actions && shown ? createPortal(
        <>
          {shown.contentClass === 'text' && isMarkdownPath(shown.absolutePath) ? toggle(
            t(mode === 'preview' ? 'viewer.viewSource' : 'viewer.viewPreview'),
            mode === 'preview' ? <Code2 size={16} aria-hidden /> : <Eye size={16} aria-hidden />,
            () => { void useFileEditorStore.getState().switchMode(tabId, mode === 'preview' ? 'source' : 'preview') }
          ) : null}
          {shown.contentClass === 'presentation' ? toggle(
            t(slideSidebar ? 'viewer.slides.hideSidebar' : 'viewer.slides.showSidebar'),
            slideSidebar ? <PanelLeftClose size={16} aria-hidden /> : <PanelLeftOpen size={16} aria-hidden />,
            () => useUIStore.getState().toggleSlideSidebar()
          ) : null}
          <OpenTargetButton
            targetPath={shown.absolutePath}
            projectRoot={workspacePath}
            tooltipLabel={t('detailPanel.openFileTitle', { path: relativePath })}
            menuAriaLabel={t('detailPanel.openFileMenuAria')}
            showPrimaryLabel
            variant="outline"
          />
        </>,
        actions
      ) : null}
      <div className={`${styles.page} ${styles.file}`} aria-busy={!file && !failed}>
        {file ? (
          <ViewerHeaderSlotContext.Provider value={actions}>
            <FileViewer
              absolutePath={file.absolutePath}
              relativePath={relativePath}
              tabId={tabId}
              sizeBytes={file.sizeBytes}
              contentClass={file.contentClass}
              wordWrap
              navigationHint={page.hint}
              navigationRevision={revision}
            />
          </ViewerHeaderSlotContext.Provider>
        ) : failed ? (
          <UnavailableNotice absolutePath={page.path} relativePath={relativePath} reason={{ kind: 'load', onRetry: retry }} />
        ) : <div className={styles.notice}><Spinner size={18} /></div>}
      </div>
    </ViewerChatContext.Provider>
  )
}

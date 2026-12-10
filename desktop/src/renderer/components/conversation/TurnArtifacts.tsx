import { memo } from 'react'
import { ExternalLink, FileText, Globe2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { filesForTurns } from '../../stores/turnDiffs'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { sameFilePath } from '../../../shared/workspaceProjectKey'
import type { FileDiff } from '../../types/toolCall'
import type { TurnFileChange } from '../../types/turnDiff'
import { basename } from '../../utils/path'
import { toAbsoluteWorkspacePath } from '../../utils/workspacePaths'
import type { ConversationFile } from './conversationFiles'
import { OpenTargetButton } from './OpenTargetButton'
import { createdTurnArtifacts } from './turnArtifactFiles'
import { Button } from '../ui/Button'
import styles from './TurnArtifacts.module.css'

export const TurnArtifacts = memo(function TurnArtifacts({ turnIds }: { turnIds: readonly string[] }): JSX.Element | null {
  const rows = useConversationStore(useShallow((s) => filesForTurns(s.turnDiffs, turnIds)))
  const workspacePath = useConversationStore((s) => s.workspacePath)
  return <TurnArtifactCards rows={rows} workspacePath={workspacePath} />
})

export const TurnArtifactCards = memo(function TurnArtifactCards({ rows, workspacePath, openPath, onOpen }: {
  rows: readonly TurnFileChange[]
  workspacePath: string
  openPath?: string
  onOpen?: (file: ConversationFile) => void
}): JSX.Element | null {
  const t = useT()
  const currentThreadId = useDetailPanelStore((s) => s.currentThreadId)
  const openFile = useDetailPanelStore((s) => s.openFile)
  const openBrowser = useDetailPanelStore((s) => s.openBrowser)
  const focusBrowserTabByUrl = useDetailPanelStore((s) => s.focusBrowserTabByUrl)
  const setActiveViewerTab = useDetailPanelStore((s) => s.setActiveViewerTab)
  const setDetailPanelVisible = useDetailPanelStore((s) => s.setDetailPanelVisible)

  const artifacts = createdTurnArtifacts(rows, workspacePath)

  if (artifacts.length === 0) return null

  async function openLocalHtml(diff: FileDiff): Promise<void> {
    if (!currentThreadId || !workspacePath) return
    const absPath = toAbsoluteWorkspacePath(workspacePath, diff.filePath)
    try {
      const { url } = await window.api.workspace.viewer.toViewerUrl({ absolutePath: absPath })
      const existing = focusBrowserTabByUrl({ threadId: currentThreadId, url })
      if (existing) {
        setActiveViewerTab(existing)
        return
      }
      const tabId = openBrowser({
        threadId: currentThreadId,
        target: `local-html:${absPath}`,
        initialUrl: url,
        initialLabel: basename(diff.filePath)
      })
      setActiveViewerTab(tabId)
      const panels = useDetailPanelStore.getState()
      const tab = panels.getThreadState(currentThreadId).tabs.find(item => item.id === tabId)
      if (tab?.kind !== 'browser') return
      await window.api.workspace.viewer.browser.create({
        tabId,
        threadId: currentThreadId,
        workspacePath: panels.currentWorkspacePath!,
        projectKey: panels.currentProjectKey,
        browserStorageId: tab.browserStorageId,
        restore: tab.restore ?? 'none',
        initialUrl: url
      })
    } catch (err) {
      console.error('Failed to open HTML preview:', err)
    }
  }

  async function openLocalFile(diff: FileDiff): Promise<void> {
    if (!currentThreadId || !workspacePath) return
    const absPath = toAbsoluteWorkspacePath(workspacePath, diff.filePath)
    try {
      const classified = await window.api.workspace.viewer.classify({ absolutePath: absPath })
      const tabId = openFile({
        threadId: currentThreadId,
        absolutePath: absPath,
        relativePath: diff.filePath,
        contentClass: classified.contentClass,
        sizeBytes: classified.sizeBytes
      })
      setActiveViewerTab(tabId)
      setDetailPanelVisible(true)
    } catch (err) {
      console.error('Failed to open file artifact:', err)
    }
  }

  return (
    <div className={styles.cards}>
      {artifacts.map(({ kind, diff }) => {
        const name = basename(diff.filePath)
        const absPath = workspacePath ? toAbsoluteWorkspacePath(workspacePath, diff.filePath) : diff.filePath
        const isHtml = kind === 'html'
        const handleCardOpen = (): void => {
          if (onOpen) onOpen({ absolutePath: absPath })
          else void (isHtml ? openLocalHtml(diff) : openLocalFile(diff))
        }
        return (
          <div key={`${kind}:${diff.filePath}`} className={styles.card} data-whole={onOpen ? '' : undefined}>
            <button
              type="button"
              className={styles.open}
              aria-label={onOpen ? undefined : isHtml
                ? t('turnArtifacts.openHtmlInBrowserAria', { file: name })
                : t('turnArtifacts.openInViewerAria', { file: name })}
              aria-haspopup={onOpen ? 'dialog' : undefined}
              aria-current={(openPath !== undefined && sameFilePath(openPath, absPath)) || undefined}
              onClick={handleCardOpen}
            >
              <span className={styles.icon}>
                {isHtml ? <Globe2 size={20} strokeWidth={1.5} /> : <FileText size={20} strokeWidth={1.5} />}
              </span>
              <span className={styles.text}>
                <span className={styles.name}>{name}</span>
                <span className={styles.kind}>
                  {isHtml ? t('turnArtifacts.htmlSubtitle') : t('turnArtifacts.markdownSubtitle')}
                </span>
              </span>
            </button>
            {onOpen ? null : isHtml ? (
              <Button
                variant="outlineGhost"
                size="toolbar"
                aria-label={t('turnArtifacts.previewAria', { file: name })}
                iconLeft={<ExternalLink size={14} strokeWidth={1.8} />}
                onClick={handleCardOpen}
                style={{ flexShrink: 0 }}
              >
                {t('turnArtifacts.preview')}
              </Button>
            ) : (
              <OpenTargetButton
                variant="outlineGhost"
                targetPath={absPath}
                projectRoot={workspacePath}
                tooltipLabel={t('turnArtifacts.openTitle', { path: diff.filePath })}
                menuAriaLabel={t('turnArtifacts.openMenuAria')}
                showPrimaryLabel
                primaryButtonLabel={t('threadHeader.open')}
              />
            )}
          </div>
        )
      })}
    </div>
  )
})

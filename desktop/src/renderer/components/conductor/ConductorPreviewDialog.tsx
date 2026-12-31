import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { LayerBoundary } from '../../contexts/LayerContext'
import { useT } from '../../contexts/LocaleContext'
import { useConductorPreviewStore, type ConductorPreview, type PreviewPage } from '../../stores/conductorPreviewStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useFileEditorStore } from '../../stores/fileEditorStore'
import { isSideChatRunning, sideChatNeedsResponse, useSideChatStore, type SideChat, type WatchedChat } from '../../stores/sideChatStore'
import { useUIStore } from '../../stores/uiStore'
import { basename } from '../../utils/path'
import { toWorkspaceRelativePath } from '../../utils/workspacePaths'
import { ConversationFilesContext, type ConversationFiles } from '../conversation/conversationFiles'
import { useReleaseFileEditor } from '../detail/viewers/useReleaseFileEditor'
import { DragHandle } from '../layout/DragHandle'
import { ResizeEdgeGlow } from '../layout/ResizeEdgeGlow'
import { SegmentedControl } from '../settings/ui/SegmentedControl'
import { SideChatView } from '../sideChat/SideChatTab'
import { Button } from '../ui/Button'
import { DialogCloseButton } from '../ui/DialogCloseButton'
import { Spinner } from '../ui/Spinner'
import { PreviewBrowserContent } from './PreviewBrowserContent'
import { PreviewFileContent } from './PreviewFileContent'
import { PreviewImageContent } from './PreviewImageContent'
import { PreviewPageContent } from './PreviewPageContent'
import styles from './ConductorPreviewDialog.module.css'

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [contenteditable="true"], [tabindex="0"]'
const EDGE = 28
const CHAT_MIN_WIDTH = 380
const CHAT_MIN_SHARE = 0.25
const CHAT_MAX_SHARE = 0.6

function clampChatShare(share: number, dialogWidth: number): number {
  return Math.min(CHAT_MAX_SHARE, Math.max(CHAT_MIN_SHARE, CHAT_MIN_WIDTH / dialogWidth, share))
}

function editorTabId(page: PreviewPage): string | null {
  return page.kind === 'file' && !/\.html?$/i.test(page.path) ? `conductor-preview:${page.path}` : null
}

export function ConductorPreviewDialog(): JSX.Element | null {
  const preview = useConductorPreviewStore((state) => state.preview)
  const revision = useConductorPreviewStore((state) => state.revision)
  const currentThreadId = useDetailPanelStore((state) => state.currentThreadId)
  const inConversation = useUIStore((state) => state.activeMainView === 'conversation')
  const left = preview !== null && (!inConversation || currentThreadId !== preview.parentThreadId)
  useEffect(() => {
    if (left) useConductorPreviewStore.getState().close()
  }, [left])
  return preview && !left ? <PreviewDialog key={preview.chat.threadId} preview={preview} revision={revision} /> : null
}

function useWatchedChat(parentThreadId: string, chat: WatchedChat): { side: SideChat | undefined; failed: boolean; retry: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(false)
  const watched = useRef(chat)
  useEffect(() => {
    let active = true
    const { threadId } = watched.current
    setSettled(false)
    void useSideChatStore.getState().watchFollowed(parentThreadId, watched.current).then(() => { if (active) setSettled(true) })
    return () => {
      active = false
      useSideChatStore.getState().unwatchFollowed(threadId)
    }
  }, [attempt, parentThreadId])
  const side = useSideChatStore((state) => {
    for (const candidate of state.chats.values()) if (candidate.threadId === chat.threadId) return candidate
    return undefined
  })
  return { side, failed: settled && !side, retry: () => setAttempt((value) => value + 1) }
}

function useShownPage({ parentThreadId, chat, page }: ConductorPreview, revision: number): {
  shown: { page: PreviewPage; revision: number }
  close: () => void
} {
  const [shown, setShown] = useState({ page, revision })
  const release = useReleaseFileEditor()
  const tabId = editorTabId(shown.page)

  useEffect(() => {
    if (revision === shown.revision) return
    const next = { page, revision }
    if (!tabId || tabId === editorTabId(page)) {
      setShown(next)
      return
    }
    void release(tabId).then((released) => {
      if (released) setShown(next)
      else useConductorPreviewStore.getState().open({ parentThreadId, chat, page: shown.page })
    })
  }, [chat, page, parentThreadId, release, revision, shown, tabId])

  useEffect(() => {
    if (!tabId) return
    return () => {
      const editors = useFileEditorStore.getState()
      void editors.save(tabId).then((saved) => {
        const preview = useConductorPreviewStore.getState().preview
        if (saved && !(preview && editorTabId(preview.page) === tabId)) editors.discard(tabId)
      })
    }
  }, [tabId])

  const closing = useRef(false)
  const close = useCallback(() => {
    if (closing.current) return
    closing.current = true
    void (tabId ? release(tabId) : Promise.resolve(true)).then((released) => {
      closing.current = false
      if (released) useConductorPreviewStore.getState().close()
    })
  }, [release, tabId])
  return { shown, close }
}

function usePageHole(page: HTMLElement | null): string | undefined {
  const [clip, setClip] = useState<string>()
  useLayoutEffect(() => {
    if (!page) {
      setClip(undefined)
      return
    }
    const update = (): void => {
      const { left, top, right, bottom } = page.getBoundingClientRect()
      const { innerWidth: width, innerHeight: height } = window
      setClip(`path(evenodd, "M0 0H${width}V${height}H0Z M${left} ${top}H${right}V${bottom}H${left}Z")`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(page)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [page])
  return clip
}

function PreviewChatPane({ children }: { children: ReactNode }): JSX.Element {
  const share = useConductorPreviewStore((state) => state.chatShare)
  const pane = useRef<HTMLDivElement>(null)
  const [dividerActive, setDividerActive] = useState(false)
  const resize = useCallback((delta: number): void => {
    const dialogWidth = pane.current!.parentElement!.clientWidth
    const { chatShare, setChatShare } = useConductorPreviewStore.getState()
    setChatShare(clampChatShare(clampChatShare(chatShare, dialogWidth) - delta / dialogWidth, dialogWidth))
  }, [])
  return (
    <div
      ref={pane}
      className={styles.chat}
      style={{
        '--preview-chat-width': `clamp(${CHAT_MIN_WIDTH}px, ${share * 100}%, ${CHAT_MAX_SHARE * 100}%)`
      } as CSSProperties}
    >
      <div className={styles.chatContent}>{children}</div>
      <DragHandle
        className={styles.divider}
        onDrag={resize}
        onActiveChange={setDividerActive}
        style={{ position: 'absolute', top: 0, bottom: 0, left: 'calc(var(--resize-divider-hit-width) / -2)' }}
      />
      <ResizeEdgeGlow active={dividerActive} testId="preview-chat-divider-glow" />
    </div>
  )
}

function PreviewDialog({ preview, revision }: { preview: ConductorPreview; revision: number }): JSX.Element {
  const t = useT()
  const { parentThreadId, chat } = preview
  const { shown, close } = useShownPage(preview, revision)
  const { page } = shown
  const tabId = editorTabId(page)
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const [heading, setHeading] = useState<HTMLElement | null>(null)
  const [pageBody, setPageBody] = useState<HTMLElement | null>(null)
  const clipPath = usePageHole(pageBody)
  const [view, setView] = useState<'page' | 'chat'>('page')
  const { side, failed: chatFailed, retry } = useWatchedChat(parentThreadId, chat)
  const name = page.kind === 'file' ? basename(page.path)
    : page.kind === 'image' ? page.image.title?.trim() || t('imagePreview.untitled') : page.name
  const workspacePath = side?.effectiveWorkspacePath || chat.workspacePath
  const address = page.kind === 'file' ? toWorkspaceRelativePath(workspacePath, page.path) : ''

  const returnFocus = useRef(0)
  useEffect(() => {
    cancelAnimationFrame(returnFocus.current)
    dialogRef.current?.focus({ preventScroll: true })
    // Both the dialog's composer and the one its close brings back in the chat's tab take focus when they mount.
    return () => { returnFocus.current = requestAnimationFrame(() => opener?.focus({ preventScroll: true })) }
  }, [opener])

  useEffect(() => setView('page'), [page])

  const running = side !== undefined && isSideChatRunning(side)
  const files = useMemo<ConversationFiles>(() => ({
    workspacePath,
    open: ({ absolutePath, ...place }) => useConductorPreviewStore.getState().open({
      parentThreadId, chat, page: { kind: 'file', path: absolutePath, ...place }
    }),
    openImage: (image) => useConductorPreviewStore.getState().open({ parentThreadId, chat, page: { kind: 'image', image } }),
    webDestination: 'systemBrowser'
  }), [chat, parentThreadId, workspacePath])

  // A comment card or menu that closes can leave the focus on the body, outside the dialog's own key handling.
  useEffect(() => {
    const recover = (event: globalThis.KeyboardEvent): void => {
      if (document.activeElement !== document.body) return
      event.stopPropagation()
      dialogRef.current?.focus({ preventScroll: true })
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', recover, true)
    return () => window.removeEventListener('keydown', recover, true)
  }, [close])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const dialog = event.currentTarget
    const target = event.target as Element
    if (!dialog.contains(target)) return
    if (event.key === 'Tab') {
      if (event.defaultPrevented) return
      const stops = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.offsetParent !== null)
      const edge = event.shiftKey ? stops[0] : stops.at(-1)
      if (target === edge || target === dialog) {
        event.preventDefault()
        ;(event.shiftKey ? stops.at(-1) : stops[0])?.focus()
      }
      return
    }
    const inChat = target.closest('[data-side-chat]') !== null
    if (event.key === 'Escape' && !event.defaultPrevented && !(inChat && side && (running || sideChatNeedsResponse(side)))) {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (!inChat) {
      // The conductor's own approval listens on the window for Enter and Escape.
      event.stopPropagation()
    }
  }

  const titleBar = window.api.platform === 'darwin' ? 0 : window.api.titleBarOverlayHeight
  return createPortal(
    <LayerBoundary blocksNativeViews>
      <ConversationFilesContext.Provider value={files}>
        <div
          className={styles.scrim}
          style={{ '--preview-dialog-top': `${Math.max(EDGE, titleBar + 8)}px`, clipPath } as CSSProperties}
          onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}
        >
          <div
            ref={dialogRef}
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-label={name}
            tabIndex={-1}
            data-view={view}
            onKeyDown={onKeyDown}
          >
            <header className={styles.header}>
              <span ref={setHeading} className={styles.heading}>
                {page.kind === 'server' ? null : (
                  <>
                    <span className={styles.title}>{name}</span>
                    {address && address !== name ? <span className={styles.address}>{address}</span> : null}
                  </>
                )}
              </span>
              <span className={styles.switch}>
                <SegmentedControl
                  value={view}
                  options={[
                    { value: 'page', label: t(page.kind === 'image' ? 'imagePreview.untitled' : tabId ? 'conductor.preview.file' : 'conductor.preview.page') },
                    { value: 'chat', label: t('conductor.preview.chat') }
                  ]}
                  onChange={setView}
                  ariaLabel={t('conductor.preview.view')}
                />
              </span>
              <span ref={setActions} className={styles.actions} />
              <DialogCloseButton label={t('common.close')} onClose={close} />
            </header>
            <div className={styles.body}>
              {page.kind === 'file' && tabId ? (
                <PreviewFileContent
                  key={page.path}
                  page={page}
                  revision={shown.revision}
                  tabId={tabId}
                  relativePath={address}
                  workspacePath={workspacePath}
                  side={side}
                  actions={actions}
                />
              ) : page.kind === 'file' ? (
                <PreviewPageContent chat={chat} page={page} chatKey={side?.key ?? null} running={running} actions={actions} onPageShown={setPageBody} />
              ) : page.kind === 'image' ? (
                <PreviewImageContent key={page.image.key} image={page.image} workspacePath={workspacePath} side={side} actions={actions} />
              ) : (
                <PreviewBrowserContent
                  chat={chat}
                  page={page}
                  folder={workspacePath}
                  draftKey={side?.key ?? null}
                  heading={heading}
                  onPageShown={setPageBody}
                  onEmpty={close}
                />
              )}
              <PreviewChatPane>
                {side && (side.status !== 'starting' || side.turns.length > 0) ? <SideChatView chat={side} /> : (
                  <div className={styles.notice} role="status">
                    {chatFailed ? (
                      <>
                        <p>{t('conductor.preview.chatFailed')}</p>
                        <Button size="sm" variant="secondary" onClick={retry}>{t('common.retry')}</Button>
                      </>
                    ) : <Spinner size={18} />}
                  </div>
                )}
              </PreviewChatPane>
            </div>
          </div>
        </div>
      </ConversationFilesContext.Provider>
    </LayerBoundary>,
    document.body
  )
}

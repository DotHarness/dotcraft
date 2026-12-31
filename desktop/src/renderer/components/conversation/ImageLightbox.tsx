import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { LayerBoundary } from '../../contexts/LayerContext'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { openFileViewer } from '../../utils/conversationDeepLink'
import { CommentToggle, useCommentMode } from '../detail/viewers/spots/CommentToggle'
import { SpotLayer } from '../detail/viewers/spots/SpotLayer'
import { ViewerChatContext, type ViewerChat } from '../detail/viewers/viewerChat'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import pill from '../ui/HeaderPill.module.css'
import { IconButton } from '../ui/IconButton'
import { onComposerSubmit } from './composerSend'
import { ConversationFilesContext } from './conversationFiles'
import { ComposerDockContext } from './imagePreview/composerDock'
import { resolveGalleryImageSrc, type GalleryImage } from './imagePreview/galleryImages'
import { imageContextMenuEntries, openImageTab } from './imagePreview/imageActions'
import styles from './imagePreview/ImagePreview.module.css'
import { ImagePreviewHeader } from './imagePreview/ImagePreviewHeader'
import { movedBeyondClickSlop, stepGalleryIndex, stepImageZoom } from './imagePreview/imageZoom'
import { handOffImage } from './imagePreview/imageHandoff'
import { useImageComments } from './imagePreview/useImageComments'
import { useImageStage } from './imagePreview/useImageStage'

interface ImageLightboxProps {
  images: GalleryImage[]
  initialIndex: number
  offersPanel?: boolean
  onClose: () => void
}

const MENU_Z_INDEX = 35010
const COMPOSER = '[data-preview-composer]'
const COMMENT_CARD = '.dc-preview-comment__card'
const NON_BACKDROP_TARGETS =
  `button, a, input, textarea, select, [role="toolbar"], [role="menu"], [role="menuitem"], ${COMPOSER}, ${COMMENT_CARD}`
const UNSIZED = { width: 300, height: 150 }

export function ImageLightbox({ images: gallery, initialIndex, offersPanel = true, onClose }: ImageLightboxProps): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const dock = useContext(ComposerDockContext)
  const chatFiles = useContext(ConversationFilesContext)
  const [index, setIndex] = useState(() => Math.min(Math.max(initialIndex, 0), gallery.length - 1))
  const image = gallery[Math.min(index, gallery.length - 1)]
  const [resolved, setResolved] = useState<{ key: string; src: string } | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ key: string; width: number; height: number } | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [imageMenu, setImageMenu] = useState<ContextMenuPosition | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const slotRef = useRef<HTMLDivElement>(null)
  const backdropPressRef = useRef<{ x: number; y: number } | null>(null)

  const currentImage = !image.src && resolved?.key === image.key ? { ...image, src: resolved.src } : image
  const natural = loaded?.key === image.key ? loaded : null
  const failed = failedKey === image.key
  const comments = useImageComments(currentImage, dock)
  const commentMode = useCommentMode(comments)
  const { active: marking, leave: leaveCommenting } = commentMode
  const stage = useImageStage(natural, !marking || spaceHeld)
  const { applyZoom, reset, scrollRef, sheetRef } = stage
  const hasPrevious = stepGalleryIndex(index, -1, gallery.length) != null
  const hasNext = stepGalleryIndex(index, 1, gallery.length) != null

  useEffect(() => {
    if (image.src) return
    let cancelled = false
    resolveGalleryImageSrc(image)
      .then((value) => { if (!cancelled) setResolved({ key: image.key, src: value }) })
      .catch(() => { if (!cancelled) setFailedKey(image.key) })
    return () => { cancelled = true }
  }, [image])

  const lend = dock?.lend
  useLayoutEffect(() => lend?.(slotRef.current!), [lend])

  const threadId = dock?.threadId
  useEffect(() => (threadId ? onComposerSubmit(threadId, onClose) : undefined), [onClose, threadId])

  const goTo = useCallback((delta: 1 | -1): void => {
    const next = stepGalleryIndex(index, delta, gallery.length)
    if (next == null) return
    reset()
    leaveCommenting()
    setIndex(next)
  }, [gallery.length, index, leaveCommenting, reset])

  const leave = useCallback((): void => {
    if (marking) leaveCommenting()
    else onClose()
  }, [leaveCommenting, marking, onClose])

  const percentRef = useRef(stage.percent)
  percentRef.current = stage.percent

  useEffect(() => {
    let menuOwnsEscape = false
    function onKeyDown(event: KeyboardEvent): void {
      const target = event.target instanceof Element ? event.target : null
      const inside = target?.closest(`${COMPOSER}, ${COMMENT_CARD}`)
      if (event.key === 'Escape') {
        menuOwnsEscape = imageMenu != null || rootRef.current?.querySelector('[aria-haspopup][aria-expanded="true"]') != null
        if (menuOwnsEscape || inside || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        leave()
        return
      }
      if (imageMenu || inside || event.defaultPrevented) return
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (event.code === 'Space') {
        if (target?.closest('button, [role="button"]')) return
        event.preventDefault()
        setSpaceHeld(true)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        applyZoom(stepImageZoom(percentRef.current, 1))
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        applyZoom(stepImageZoom(percentRef.current, -1))
      } else if (event.key === '0') {
        event.preventDefault()
        applyZoom(null)
      } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.shiftKey) {
        if (target?.closest('[role="toolbar"], [role="menu"]')) return
        event.preventDefault()
        event.stopPropagation()
        goTo(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    function onUnhandledEscape(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || menuOwnsEscape) return
      if (!(event.target instanceof Element) || !event.target.closest(COMPOSER)) return
      event.preventDefault()
      leave()
    }
    function onKeyUp(event: KeyboardEvent): void {
      if (event.code === 'Space') setSpaceHeld(false)
    }
    function onBlur(): void {
      setSpaceHeld(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keydown', onUnhandledEscape)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keydown', onUnhandledEscape)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [applyZoom, goTo, imageMenu, leave])

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    rootRef.current?.focus({ preventScroll: true })
    return () => {
      const focused = document.activeElement
      if (!focused || focused === document.body) previous?.focus({ preventScroll: true })
    }
  }, [])

  const viewerChat = useMemo<ViewerChat | null>(() => dock && {
    threadId: dock.threadId,
    workspacePath: dock.workspacePath,
    turns: [],
    reveal: null,
    onRevealed: () => {},
    focusComposer: dock.focus
  }, [dock])

  const isBackdropTarget = (event: ReactPointerEvent | ReactMouseEvent): boolean => {
    const target = event.target
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return false
    if (target.closest(NON_BACKDROP_TARGETS)) return false
    const rect = sheetRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return true
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
  }

  const { src } = currentImage
  const filePath = !chatFiles || chatFiles.open ? currentImage.revealPath : undefined
  const openInPanel = !offersPanel || !dock || !(filePath || src) ? undefined : (): void => {
    const panelThreadId = useDetailPanelStore.getState().currentThreadId ?? dock.threadId
    void handOffImage({
      target: filePath ? { path: filePath } : { src: src! },
      from: { scrim: rootRef.current, image: sheetRef.current, composer: slotRef.current!.querySelector<HTMLElement>('[data-composer-root]') },
      open: async () => {
        if (filePath) {
          if (!chatFiles) {
            return openFileViewer({ absolutePath: filePath, workspacePath: dock.workspacePath, threadId: panelThreadId, forceNew: false, t })
          }
          chatFiles.open!({ absolutePath: filePath })
          return true
        }
        const shown = { ...currentImage, src: src! }
        if (chatFiles) chatFiles.openImage(shown)
        else openImageTab(shown, panelThreadId, t)
        return true
      },
      close: () => flushSync(onClose)
    })
  }

  const canPan = !marking && stage.overflowing || spaceHeld
  const alt = image.title?.trim() || t('imagePreview.imageAlt', { index: index + 1 })
  const lightbox = (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('imagePreview.label')}
      tabIndex={-1}
      className={styles.overlay}
      data-docked={dock ? '' : undefined}
      onPointerDownCapture={(event) => {
        backdropPressRef.current = event.isPrimary && event.button === 0 && isBackdropTarget(event)
          ? { x: event.clientX, y: event.clientY }
          : null
      }}
      onPointerMoveCapture={(event) => {
        const press = backdropPressRef.current
        if (press && movedBeyondClickSlop(press, { x: event.clientX, y: event.clientY })) {
          backdropPressRef.current = null
        }
      }}
      onPointerCancelCapture={() => { backdropPressRef.current = null }}
      onClick={(event) => {
        const pressed = backdropPressRef.current != null
        backdropPressRef.current = null
        if (pressed && !event.defaultPrevented && isBackdropTarget(event)) leave()
      }}
    >
      <ImagePreviewHeader
        image={currentImage}
        zoom={stage.zoom}
        percent={stage.percent}
        workspacePath={dock?.workspacePath}
        addToChatThreadId={dock?.threadId}
        onZoom={applyZoom}
        onOpenInPanel={openInPanel}
        onClose={onClose}
      />

      <div className={styles.body}>
        <div className={styles.gutter}>
          {hasPrevious && (
            <IconButton
              size={40}
              radius={20}
              className={pill.pill}
              label={t('imagePreview.previous')}
              tooltipLabel={t('imagePreview.previous')}
              onClick={() => goTo(-1)}
              icon={<ChevronLeft size={20} strokeWidth={2} aria-hidden />}
            />
          )}
        </div>
        <div
          ref={scrollRef}
          className={styles.scroller}
          data-zoomed={stage.zoom === null ? undefined : ''}
          data-pan={canPan ? (stage.panning ? 'active' : 'ready') : undefined}
          {...stage.panHandlers}
        >
          <div className={styles.stage}>
            {failed ? (
              <div role="status" className={styles.loadFailed}>{t('imagePreview.loadFailed')}</div>
            ) : currentImage.src ? (
              <div
                ref={sheetRef}
                className={styles.sheet}
                style={stage.size ?? { opacity: 0, ...UNSIZED }}
                onContextMenu={(event) => {
                  if (event.target instanceof Element && event.target.closest(COMMENT_CARD)) return
                  event.preventDefault()
                  event.stopPropagation()
                  setImageMenu({ x: event.clientX, y: event.clientY })
                }}
              >
                <img
                  src={currentImage.src}
                  alt={alt}
                  draggable={false}
                  className={styles.image}
                  onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                    const size = naturalWidth && naturalHeight ? { width: naturalWidth, height: naturalHeight } : UNSIZED
                    setLoaded({ key: image.key, ...size })
                  }}
                  onError={() => setFailedKey(image.key)}
                />
                {natural && comments.available && comments.path && (
                  <ViewerChatContext.Provider value={viewerChat}>
                    <SpotLayer
                      key={image.key}
                      path={comments.path}
                      scroller={scrollRef}
                      commenting={marking && !spaceHeld}
                      reveal={null}
                      onRevealed={() => {}}
                    />
                  </ViewerChatContext.Provider>
                )}
              </div>
            ) : null}
          </div>
        </div>
        <div className={styles.gutter}>
          {hasNext && (
            <IconButton
              size={40}
              radius={20}
              className={pill.pill}
              label={t('imagePreview.next')}
              tooltipLabel={t('imagePreview.next')}
              onClick={() => goTo(1)}
              icon={<ChevronRight size={20} strokeWidth={2} aria-hidden />}
            />
          )}
        </div>
      </div>

      {dock && (
        <div className={styles.footer}>
          {comments.available && !failed && (
            <CommentToggle mode={commentMode} disabled={comments.preparing || !natural} />
          )}
          <div ref={slotRef} className={styles.composer} data-preview-composer />
        </div>
      )}

      {imageMenu && (
        <ContextMenu
          items={imageContextMenuEntries(currentImage, { t, locale, addToChatThreadId: threadId })}
          position={imageMenu}
          zIndex={MENU_Z_INDEX}
          onClose={() => setImageMenu(null)}
        />
      )}
    </div>
  )

  return createPortal(
    <LayerBoundary blocksNativeViews>{lightbox}</LayerBoundary>,
    document.body
  )
}

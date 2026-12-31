import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { fileComments } from '../../../conversation/imagePreview/useImageComments'
import { Skeleton } from '../../../ui/Skeleton'
import { FileChangedNotice } from '../FileChangedNotice'
import type { FilePreviewProps } from '../filePreview'
import { CommentToggle, useCommentMode } from '../spots/CommentToggle'
import { SheetScroller, type SheetSize } from '../spots/SheetScroller'
import { SpotLayer } from '../spots/SpotLayer'
import { UnavailableNotice } from '../UnavailableNotice'
import { useViewerFileVersion } from '../useViewerFileVersion'
import { useCommentThreadId, useFileReveal } from '../viewerChat'
import { usePdfDocument } from './pdfDocument'
import { PageRail, railInset, scrollToPage } from './PageRail'
import { PdfLinks } from './PdfLinks'
import { PdfPage, pdfPageSize } from './PdfPage'
import { PdfPassword } from './PdfPassword'
import { PdfTextLayer } from './PdfTextLayer'
import { usePdfFind } from './usePdfFind'
import { usePdfSelection } from './usePdfSelection'
import styles from './PdfViewer.module.css'

export function PdfViewer({ absolutePath, relativePath, tabId }: FilePreviewProps): JSX.Element {
  const t = useT()
  const { version, stale, refresh } = useViewerFileVersion(absolutePath)
  const { reveal, onRevealed } = useFileReveal(tabId)
  const comments = fileComments(absolutePath, useCommentThreadId() !== null)
  const mode = useCommentMode(comments)
  const { pdf, lock, failed } = usePdfDocument(absolutePath, version)
  const [size, setSize] = useState<SheetSize | null>(null)
  const [docked, setDocked] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!pdf) return
    let disposed = false
    void pdfPageSize(pdf, 1).then((first) => { if (!disposed) setSize(first) })
    return () => { disposed = true }
  }, [pdf])

  const ready = pdf !== null && size !== null
  const find = usePdfFind(ready ? pdf : null, root)
  const passage = usePdfSelection(root, ready)
  const jump = useCallback((page: number, from: number) => scrollToPage(root.current!.querySelector('[data-paged]')!, page, from), [])
  useEffect(() => {
    if (!ready || !reveal) return
    const sheet = root.current?.querySelectorAll('[data-sheet]')[(reveal.location.page ?? 0) - 1]
    if (sheet) sheet.scrollIntoView({ block: 'nearest' })
    else onRevealed(reveal.revision)
  }, [onRevealed, ready, reveal])

  if (failed) {
    return <UnavailableNotice absolutePath={absolutePath} relativePath={relativePath} reason={{ kind: 'load', onRetry: refresh }} />
  }
  if (lock) return <PdfPassword lock={lock} />
  if (!ready) {
    return (
      <div role="status" aria-busy="true" aria-label={t('quickOpen.loading')} style={{ padding: 24 }}>
        <Skeleton width="100%" height={480} radius={4} />
      </div>
    )
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      find.open()
    } else mode.onKeyDown(event)
  }
  return (
    <div ref={root} className={styles.root} tabIndex={-1} data-viewer-find onKeyDown={onKeyDown}>
      {stale && <FileChangedNotice onRefresh={refresh} />}
      <SheetScroller
        size={size}
        paged
        inset={railInset(pdf.numPages, docked)}
        rail={pdf.numPages > 1 && ((scroller) => (
          <PageRail pdf={pdf} estimate={size} scroller={scroller} docked={docked} onDockedChange={setDocked} />
        ))}
        tools={comments.available && <CommentToggle mode={mode} disabled={false} />}
      >
        {(scale, scroller) => Array.from({ length: pdf.numPages }, (_, index) => (
          <PdfPage key={index} pdf={pdf} number={index + 1} scale={scale} estimate={size} scroller={scroller}>
            <PdfTextLayer pdf={pdf} number={index + 1} scale={scale} onRuns={find.onRuns} />
            <PdfLinks pdf={pdf} number={index + 1} onJump={jump} />
            <SpotLayer
              path={absolutePath}
              page={index + 1}
              scroller={scroller}
              commenting={mode.active}
              passage={passage?.page === index + 1 ? passage : null}
              reveal={reveal}
              onRevealed={onRevealed}
            />
          </PdfPage>
        ))}
      </SheetScroller>
      {find.panel}
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { Skeleton } from '../../../ui/Skeleton'
import { FileChangedNotice } from '../FileChangedNotice'
import { formatPreviewSize, type FilePreviewProps } from '../filePreview'
import { SheetScroller, type SheetSize } from '../spots/SheetScroller'
import { SpotLayer } from '../spots/SpotLayer'
import { UnavailableNotice } from '../UnavailableNotice'
import { useViewerFileVersion } from '../useViewerFileVersion'
import { useFileReveal } from '../viewerChat'
import { usePdfDocument } from './pdfDocument'
import { PdfPage, pdfPageSize } from './PdfPage'

export function PdfViewer({ absolutePath, relativePath, tabId, sizeBytes }: FilePreviewProps): JSX.Element {
  const t = useT()
  const { version, stale, refresh } = useViewerFileVersion(absolutePath)
  const { reveal, onRevealed } = useFileReveal(tabId)
  const { pdf, failed } = usePdfDocument(absolutePath, version)
  const [size, setSize] = useState<SheetSize | null>(null)
  const [page, setPage] = useState(1)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!pdf) return
    let disposed = false
    void pdfPageSize(pdf, 1).then((first) => { if (!disposed) setSize(first) })
    return () => { disposed = true }
  }, [pdf])

  const ready = pdf !== null && size !== null
  useEffect(() => {
    if (!ready || !reveal) return
    const sheet = root.current?.querySelectorAll('[data-sheet]')[(reveal.location.page ?? 0) - 1]
    if (sheet) sheet.scrollIntoView({ block: 'nearest' })
    else onRevealed(reveal.revision)
  }, [onRevealed, ready, reveal])

  if (failed) {
    return <UnavailableNotice absolutePath={absolutePath} relativePath={relativePath} reason={{ kind: 'load', onRetry: refresh }} />
  }
  if (!ready) {
    return (
      <div role="status" aria-busy="true" aria-label={t('quickOpen.loading')} style={{ padding: 24 }}>
        <Skeleton width="100%" height={480} radius={4} />
      </div>
    )
  }
  return (
    <div ref={root} style={{ display: 'contents' }}>
      {stale && <FileChangedNotice onRefresh={refresh} />}
      <SheetScroller
        size={size}
        paged
        info={[`${page} / ${pdf.numPages}`, sizeBytes !== undefined && formatPreviewSize(sizeBytes)].filter(Boolean).join(' · ')}
        onScroll={(scroller) => {
          const middle = scroller.getBoundingClientRect().top + scroller.clientHeight / 2
          const sheets = [...scroller.querySelectorAll('[data-sheet]')]
          setPage(Math.max(1, sheets.filter((sheet) => sheet.getBoundingClientRect().top <= middle).length))
        }}
      >
        {(scale, scroller) => Array.from({ length: pdf.numPages }, (_, index) => (
          <PdfPage key={index} pdf={pdf} number={index + 1} scale={scale} estimate={size} scroller={scroller}>
            <SpotLayer path={absolutePath} page={index + 1} scroller={scroller} reveal={reveal} onRevealed={onRevealed} />
          </PdfPage>
        ))}
      </SheetScroller>
    </div>
  )
}

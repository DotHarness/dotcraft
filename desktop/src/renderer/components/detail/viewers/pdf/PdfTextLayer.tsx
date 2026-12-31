import { useEffect, useRef, type CSSProperties } from 'react'
import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist'
import { CSS_PIXELS_PER_POINT } from './PdfPage'
import { TEXT_CONTENT } from './pdfText'
import styles from './PdfTextLayer.module.css'

export function PdfTextLayer({ pdf, number, scale, onRuns }: {
  pdf: PDFDocumentProxy
  number: number
  scale: number
  onRuns: (page: number, runs: HTMLElement[] | null) => void
}): JSX.Element {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = host.current!
    let layer: TextLayer | undefined
    let disposed = false
    void (async () => {
      const page = await pdf.getPage(number)
      if (disposed) return
      layer = new TextLayer({
        textContentSource: page.streamTextContent(TEXT_CONTENT),
        container,
        viewport: page.getViewport({ scale: CSS_PIXELS_PER_POINT })
      })
      await layer.render()
      if (disposed) return
      const end = document.createElement('div')
      end.className = styles.end!
      container.append(end)
      onRuns(number, layer.textDivs)
    })().catch((error: unknown) => { if (!disposed) console.error(`Failed to read PDF page ${number}:`, error) })
    return () => {
      disposed = true
      layer?.cancel()
      container.replaceChildren()
      onRuns(number, null)
    }
  }, [number, onRuns, pdf])

  return (
    <div
      ref={host}
      className={styles.text}
      data-pdf-text={number}
      style={{ '--total-scale-factor': scale * CSS_PIXELS_PER_POINT } as CSSProperties}
    />
  )
}

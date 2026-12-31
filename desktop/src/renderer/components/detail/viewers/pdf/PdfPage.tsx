import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { SheetSize } from '../spots/SheetScroller'
import styles from '../spots/spots.module.css'

export const CSS_PIXELS_PER_POINT = 96 / 72
const MAX_PIXELS = 16_000_000
const ZOOM_SETTLE_MS = 120

export async function pdfPageSize(pdf: PDFDocumentProxy, number: number): Promise<SheetSize> {
  const { width, height } = (await pdf.getPage(number)).getViewport({ scale: CSS_PIXELS_PER_POINT })
  return { width, height }
}

export function PdfPage({ pdf, number, scale, estimate, scroller, children }: {
  pdf: PDFDocumentProxy
  number: number
  scale: number | ((size: SheetSize) => number)
  estimate: SheetSize
  scroller: RefObject<HTMLDivElement | null>
  children?: ReactNode
}): JSX.Element {
  const sheet = useRef<HTMLDivElement>(null)
  const drawing = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [size, setSize] = useState(estimate)
  const shown = typeof scale === 'number' ? scale : scale(size)

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: scroller.current, rootMargin: '100% 0px' })
    observer.observe(sheet.current!)
    return () => observer.disconnect()
  }, [scroller])

  useEffect(() => {
    const host = drawing.current!
    if (!near) {
      host.replaceChildren()
      return
    }
    let task: RenderTask | undefined
    let disposed = false
    const draw = async (): Promise<void> => {
      const [page, own] = await Promise.all([pdf.getPage(number), pdfPageSize(pdf, number)])
      if (disposed) return
      setSize(own)
      const density = Math.min(window.devicePixelRatio * (typeof scale === 'number' ? scale : scale(own)), Math.sqrt(MAX_PIXELS / (own.width * own.height)))
      const viewport = page.getViewport({ scale: CSS_PIXELS_PER_POINT * density })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      task = page.render({ canvas, viewport })
      await task.promise
      if (!disposed) host.replaceChildren(canvas)
    }
    const timer = window.setTimeout(() => {
      draw().catch((error: unknown) => { if (!disposed) console.error(`Failed to draw PDF page ${number}:`, error) })
    }, host.hasChildNodes() ? ZOOM_SETTLE_MS : 0)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      task?.cancel()
    }
  }, [near, number, pdf, scale])

  return (
    <div ref={sheet} className={`${styles.sheet} ${styles.page}`} data-sheet style={{ width: size.width * shown, height: size.height * shown }}>
      <div ref={drawing} />
      {near ? children : null}
    </div>
  )
}

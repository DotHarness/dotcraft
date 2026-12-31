import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { PanelLeft } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useT } from '../../../../contexts/LocaleContext'
import { IconButton } from '../../../ui/IconButton'
import type { SheetSize } from '../spots/SheetScroller'
import { PdfPage } from './PdfPage'
import styles from './PageRail.module.css'

const OPEN_DELAY_MS = 120
const PAGE_GAP = 16
const THUMBNAIL_WIDTH = 110
const thumbnailScale = ({ width }: SheetSize): number => THUMBNAIL_WIDTH / width

export function railInset(pages: number, docked: boolean): number {
  if (pages < 2) return 0
  return docked ? 166 : 24
}

function sheetsIn(scroller: HTMLElement): Element[] {
  return [...scroller.querySelectorAll('[data-sheet]')]
}

export function mostVisiblePage(scroller: HTMLElement, current: number): number {
  const view = scroller.getBoundingClientRect()
  const shown = sheetsIn(scroller).map((sheet) => {
    const { top, bottom, height } = sheet.getBoundingClientRect()
    return Math.max(0, Math.min(bottom, view.bottom) - Math.max(top, view.top)) / height
  })
  const most = Math.max(...shown)
  return shown[current - 1] === most ? current : shown.indexOf(most) + 1
}

export function scrollToPage(scroller: HTMLElement, page: number, from = 0): void {
  const { top, height } = sheetsIn(scroller)[page - 1]!.getBoundingClientRect()
  scroller.scrollBy({ top: top + from * height - scroller.getBoundingClientRect().top - PAGE_GAP })
}

export function PageRail({ pdf, estimate, scroller, docked, onDockedChange }: {
  pdf: PDFDocumentProxy
  estimate: SheetSize
  scroller: RefObject<HTMLDivElement | null>
  docked: boolean
  onDockedChange: (docked: boolean) => void
}): JSX.Element {
  const t = useT()
  const [current, setCurrent] = useState(1)
  const [peeking, setPeeking] = useState(false)
  const [drawn, setDrawn] = useState(false)
  const rail = useRef<HTMLElement>(null)
  const marks = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const openTimer = useRef<number | undefined>(undefined)
  const takesFocus = useRef(false)
  const open = docked || peeking
  if (open && !drawn) setDrawn(true)

  useEffect(() => {
    const view = scroller.current!
    const track = (): void => setCurrent((page) => mostVisiblePage(view, page))
    const observer = new ResizeObserver(track)
    observer.observe(view.firstElementChild!)
    view.addEventListener('scroll', track, { passive: true })
    return () => {
      observer.disconnect()
      view.removeEventListener('scroll', track)
    }
  }, [scroller])

  useEffect(() => () => window.clearTimeout(openTimer.current), [])

  useLayoutEffect(() => {
    const mark = marks.current!.children[current - 1] as HTMLElement
    marks.current!.scrollTop = mark.offsetTop - marks.current!.clientHeight / 2
    if (!open) return
    const thumbnail = list.current!.children[current - 1] as HTMLElement
    const { offsetTop: top, offsetHeight: height } = thumbnail
    const view = list.current!
    if (top < view.scrollTop) view.scrollTop = top
    else if (top + height > view.scrollTop + view.clientHeight) view.scrollTop = top + height - view.clientHeight
    if (takesFocus.current) thumbnail.focus({ preventScroll: true })
    takesFocus.current = false
  }, [current, open])

  const jump = (page: number): void => {
    setCurrent(page)
    scrollToPage(scroller.current!, page)
  }

  const pages = Array.from({ length: pdf.numPages }, (_, index) => index + 1)
  return (
    <nav
      ref={rail}
      className={styles.rail}
      data-open={open || undefined}
      aria-label={t('viewer.pdf.pages')}
      onMouseLeave={() => { if (!rail.current!.contains(document.activeElement)) setPeeking(false) }}
      onBlur={({ currentTarget, relatedTarget }) => { if (!currentTarget.contains(relatedTarget)) setPeeking(false) }}
    >
      <button
        ref={marks}
        type="button"
        className={styles.marks}
        aria-expanded={open}
        aria-label={t('viewer.pdf.showPages')}
        tabIndex={open ? -1 : undefined}
        onMouseEnter={({ buttons }) => {
          if (buttons === 0) openTimer.current = window.setTimeout(() => setPeeking(true), OPEN_DELAY_MS)
        }}
        onMouseLeave={() => window.clearTimeout(openTimer.current)}
        onFocus={() => {
          takesFocus.current = true
          setPeeking(true)
        }}
      >
        {pages.map((page) => <span key={page} className={styles.mark} data-current={page === current || undefined} />)}
      </button>
      <div className={styles.panel} inert={!open}>
        <div className={styles.head}>
          {t('viewer.pdf.pageCount', { count: pdf.numPages })}
          <IconButton
            size={24}
            radius={6}
            label={t(docked ? 'viewer.pdf.undockPages' : 'viewer.pdf.dockPages')}
            tooltipLabel={t(docked ? 'viewer.pdf.undockPages' : 'viewer.pdf.dockPages')}
            tooltipPlacement="bottom"
            aria-pressed={docked}
            onClick={() => {
              onDockedChange(!docked)
              setPeeking(false)
            }}
            icon={<PanelLeft size={14} aria-hidden />}
          />
        </div>
        <div ref={list} className={styles.list}>
          {drawn && pages.map((page) => (
            <button
              key={page}
              type="button"
              className={styles.thumbnail}
              aria-current={page === current ? 'page' : undefined}
              aria-label={t('viewer.pdf.page', { number: page })}
              onClick={() => jump(page)}
            >
              <span className={styles.number} style={{ minWidth: `${String(pdf.numPages).length}ch` }}>{page}</span>
              <PdfPage pdf={pdf} number={page} scale={thumbnailScale} estimate={estimate} scroller={list} />
            </button>
          ))}
        </div>
      </div>
    </nav>
  )
}

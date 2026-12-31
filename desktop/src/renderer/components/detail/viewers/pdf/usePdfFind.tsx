import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useT } from '../../../../contexts/LocaleContext'
import { applyHighlights, clearHighlights, revealRange } from '../../../../find/decorate'
import { FindPanel } from '../../../../find/FindPanel'
import { useFindStore } from '../../../../stores/findStore'
import { mostVisiblePage, scrollToPage } from './PageRail'
import { findMatches, matchRange, readPageText, type PageText } from './pdfText'

interface PdfFind {
  open: () => void
  onRuns: (page: number, runs: HTMLElement[] | null) => void
  panel: JSX.Element | null
}

const NO_PAGES: PageText[] = []

export function usePdfFind(pdf: PDFDocumentProxy | null, root: RefObject<HTMLDivElement | null>): PdfFind {
  const t = useT()
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [read, setRead] = useState<{ pdf: PDFDocumentProxy; pages: PageText[] } | null>(null)
  const [drawn, setDrawn] = useState<ReadonlyMap<number, HTMLElement[]>>(new Map())
  const unrevealed = useRef(false)

  const loaded = read !== null && read.pdf === pdf
  const pages = loaded ? read.pages : NO_PAGES
  const matches = useMemo(() => finding ? findMatches(pages, query) : [], [finding, pages, query])
  const active = matches[index]

  useEffect(() => {
    if (!finding || !pdf || loaded) return
    let disposed = false
    void (async () => {
      const texts: PageText[] = []
      for (let page = 1; page <= pdf.numPages && !disposed; page++) texts.push(await readPageText(pdf, page))
      if (!disposed) setRead({ pdf, pages: texts })
    })().catch((error: unknown) => { if (!disposed) console.error('Failed to read PDF text:', error) })
    return () => { disposed = true }
  }, [finding, loaded, pdf])

  const scroller = useCallback(() => root.current!.querySelector<HTMLElement>('[data-paged]')!, [root])

  useEffect(() => {
    if (matches.length === 0) return
    const current = mostVisiblePage(scroller(), 1)
    setIndex(Math.max(0, matches.findIndex(({ page }) => page >= current)))
  }, [matches, scroller])

  useEffect(() => {
    if (!active) return
    unrevealed.current = true
    const sheet = scroller().querySelectorAll('[data-sheet]')[active.page - 1]!.getBoundingClientRect()
    const view = scroller().getBoundingClientRect()
    if (sheet.bottom < view.top || sheet.top > view.bottom) scrollToPage(scroller(), active.page)
  }, [active, scroller])

  useEffect(() => {
    if (!finding) return
    let current: Range | undefined
    const ranges = matches.flatMap((match) => {
      const runs = drawn.get(match.page)
      const range = runs && matchRange(pages[match.page - 1]!, runs, match)
      if (!range) return []
      if (match === active) current = range
      return [range]
    })
    applyHighlights(ranges, current)
    if (current && unrevealed.current) {
      unrevealed.current = false
      revealRange(current)
    }
    return clearHighlights
  }, [active, drawn, finding, matches, pages])

  useEffect(() => {
    if (!finding) return
    useFindStore.getState().closeFind()
    return useFindStore.subscribe((state, previous) => {
      if (state.open && !previous.open) setFinding(false)
    })
  }, [finding])

  const step = (by: 1 | -1): void => setIndex((value) => (value + by + matches.length) % matches.length)

  return {
    open: () => setFinding(true),
    onRuns: useCallback((page, runs) => setDrawn((previous) => {
      const next = new Map(previous)
      if (runs) next.set(page, runs)
      else next.delete(page)
      return next
    }), []),
    panel: finding ? (
      <FindPanel
        label={t('find.title')}
        placeholder={t('find.placeholder')}
        query={query}
        hasMatches={matches.length > 0}
        counter={active ? `${index + 1} / ${matches.length}` : loaded ? t('find.noResults') : ''}
        onChange={setQuery}
        onNext={() => step(1)}
        onPrevious={() => step(-1)}
        onClose={() => {
          setFinding(false)
          setQuery('')
          root.current?.focus({ preventScroll: true })
        }}
      />
    ) : null
  }
}

import type { PDFDocumentProxy } from 'pdfjs-dist'

export const TEXT_CONTENT = { includeMarkedContent: true }
const WIDE = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]`
const BETWEEN_WIDE = new RegExp(`(?<=${WIDE})(?=${WIDE})`, 'gu')

interface TextRun {
  str: string
  hasEOL: boolean
}

export interface PageText {
  text: string
  starts: number[]
}

export interface PdfMatch {
  page: number
  start: number
  end: number
}

export function pageText(runs: Iterable<TextRun>): PageText {
  const starts: number[] = []
  let text = ''
  for (const { str, hasEOL } of runs) {
    starts.push(text.length)
    text += hasEOL ? `${str}\n` : str
  }
  return { text, starts }
}

export async function readPageText(pdf: PDFDocumentProxy, number: number): Promise<PageText> {
  const page = await pdf.getPage(number)
  const { items } = await page.getTextContent(TEXT_CONTENT)
  return pageText(items.filter((item) => 'str' in item))
}

export function findMatches(pages: readonly PageText[], query: string): PdfMatch[] {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const source = words
    .map((word) => word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(BETWEEN_WIDE, '\\n?'))
    .join('\\s+')
  const pattern = new RegExp(source, 'giu')
  return pages.flatMap(({ text }, index) =>
    [...text.matchAll(pattern)].map((match) => ({ page: index + 1, start: match.index, end: match.index + match[0].length })))
}

export function matchRange({ starts }: PageText, runs: readonly HTMLElement[], { start, end }: PdfMatch): Range | null {
  const place = (offset: number): { node: Node; offset: number } | null => {
    const run = starts.findLastIndex((from) => from <= offset)
    const node = runs[run]?.firstChild
    return node ? { node, offset: Math.min(offset - starts[run]!, node.textContent!.length) } : null
  }
  const from = place(start)
  const to = place(end - 1)
  if (!from || !to) return null
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, Math.min(to.offset + 1, to.node.textContent!.length))
  return range
}

import { useEffect, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useT } from '../../../../contexts/LocaleContext'
import { isExternalLink, openExternalLink } from '../externalLink'
import { spotBetween, type Spot } from '../spots/spotTarget'
import styles from './PdfLinks.module.css'

interface PdfPlace {
  page: number
  from: number
}

type PdfLink = { spot: Spot } & ({ url: string } | { place: PdfPlace })

interface PdfAnnotation {
  subtype: string
  rect: number[]
  url?: string
  dest?: string | unknown[] | null
}

async function findPlace(pdf: PDFDocumentProxy, dest: string | unknown[]): Promise<PdfPlace | null> {
  const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
  if (!explicit) return null
  const [target, fit, first, second] = explicit
  const page = typeof target === 'number' ? target + 1 : await pdf.getPageIndex(target) + 1
  const kind = (fit as { name?: string } | undefined)?.name
  const top = kind === 'XYZ' ? second : kind === 'FitH' || kind === 'FitBH' ? first : null
  if (typeof top !== 'number') return { page, from: 0 }
  const viewport = (await pdf.getPage(page)).getViewport({ scale: 1 })
  const y = viewport.convertToViewportPoint(0, top)[1] as number
  return { page, from: Math.min(1, Math.max(0, y / viewport.height)) }
}

async function readLinks(pdf: PDFDocumentProxy, number: number): Promise<PdfLink[]> {
  const page = await pdf.getPage(number)
  const viewport = page.getViewport({ scale: 1 })
  const annotations = (await page.getAnnotations() as PdfAnnotation[]).filter(({ subtype }) => subtype === 'Link')
  const links = await Promise.all(annotations.map(async ({ rect, url, dest }): Promise<PdfLink | null> => {
    const at = (corner: number): { x: number; y: number } => {
      const [x, y] = viewport.convertToViewportPoint(rect[corner]!, rect[corner + 1]!) as [number, number]
      return { x: x / viewport.width * 100, y: y / viewport.height * 100 }
    }
    const spot = spotBetween(at(0), at(2))
    if (isExternalLink(url)) return { spot, url }
    const place = dest ? await findPlace(pdf, dest).catch(() => null) : null
    return place && { spot, place }
  }))
  return links.filter((link) => link !== null)
}

export function PdfLinks({ pdf, number, onJump }: {
  pdf: PDFDocumentProxy
  number: number
  onJump: (page: number, from: number) => void
}): JSX.Element {
  const t = useT()
  const [links, setLinks] = useState<PdfLink[]>([])
  useEffect(() => {
    let disposed = false
    readLinks(pdf, number).then(
      (found) => { if (!disposed) setLinks(found) },
      (error: unknown) => { if (!disposed) console.error(`Failed to read links on PDF page ${number}:`, error) }
    )
    return () => { disposed = true }
  }, [number, pdf])
  return (
    <>
      {links.map((link, index) => {
        const { x, y, width, height } = link.spot
        const label = 'url' in link ? link.url : t('viewer.pdf.page', { number: link.place.page })
        return (
          <a
            key={index}
            className={styles.link}
            href={'url' in link ? link.url : '#'}
            aria-label={label}
            title={label}
            draggable={false}
            style={{ left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` }}
            onClick={(event) => {
              event.preventDefault()
              if ('url' in link) openExternalLink(link.url)
              else onJump(link.place.page, link.place.from)
            }}
          />
        )
      })}
    </>
  )
}

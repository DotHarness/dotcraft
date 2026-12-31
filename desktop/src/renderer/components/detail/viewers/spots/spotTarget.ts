import type { FileAnnotationContext } from '../../../../../shared/composerContext'

export interface Spot {
  x: number
  y: number
  width: number
  height: number
}

const QUOTE_LIMIT = 500
const QUOTE_LABEL = 40

export interface Passage {
  page: number
  text: string
  lines: Spot[]
}

const tenth = (value: number): number => Math.round(value * 10) / 10

export function spotBetween(start: { x: number; y: number }, end: { x: number; y: number }): Spot {
  return {
    x: tenth(Math.min(start.x, end.x)),
    y: tenth(Math.min(start.y, end.y)),
    width: tenth(Math.abs(end.x - start.x)),
    height: tenth(Math.abs(end.y - start.y))
  }
}

export function spotAnnotation(
  { x, y, width, height }: Spot,
  page: number | undefined
): Pick<FileAnnotationContext, 'target' | 'targetKind' | 'location'> {
  const area = width > 0 || height > 0
  const at = (left: number, top: number): string => `${Math.round(left)}%, ${Math.round(top)}%`
  const place = area ? `Area ${at(x, y)} to ${at(x + width, y + height)}` : `Point ${at(x, y)}`
  return {
    target: page ? `Page ${page} · ${place}` : place,
    targetKind: area ? 'area' : 'point',
    location: { ...(page ? { page } : {}), x, y, ...(area ? { width, height } : {}) }
  }
}

type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>

export function lineBoxes(rects: Iterable<Box>): Box[] {
  const lines: Box[] = []
  for (const { left, top, right, bottom } of [...rects].sort((a, b) => a.top - b.top)) {
    if (right <= left || bottom <= top) continue
    const line = lines.at(-1)
    if (line && top + bottom < 2 * line.bottom) {
      lines[lines.length - 1] = {
        left: Math.min(line.left, left), top: line.top, right: Math.max(line.right, right), bottom: Math.max(line.bottom, bottom)
      }
    } else lines.push({ left, top, right, bottom })
  }
  return lines
}

export function passageAnnotation({ page, text, lines }: Passage): Pick<FileAnnotationContext, 'target' | 'targetKind' | 'location'> {
  const quote = text.slice(0, QUOTE_LIMIT)
  const label = quote.length > QUOTE_LABEL ? `${quote.slice(0, QUOTE_LABEL).trimEnd()}…` : quote
  return {
    target: `Page ${page} · “${label}”`,
    targetKind: 'text',
    location: { page, ...around(lines), text: quote, lines }
  }
}

export function around(lines: Spot[]): Spot {
  const x = Math.min(...lines.map((line) => line.x))
  const y = Math.min(...lines.map((line) => line.y))
  return {
    x,
    y,
    width: tenth(Math.max(...lines.map((line) => line.x + line.width)) - x),
    height: tenth(Math.max(...lines.map((line) => line.y + line.height)) - y)
  }
}

export function spotOf({ x = 0, y = 0, width = 0, height = 0 }: FileAnnotationContext['location']): Spot {
  return { x, y, width, height }
}

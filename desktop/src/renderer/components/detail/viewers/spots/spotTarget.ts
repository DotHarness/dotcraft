import type { FileAnnotationContext } from '../../../../../shared/composerContext'

export interface Spot {
  x: number
  y: number
  width: number
  height: number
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

export function spotOf({ x = 0, y = 0, width = 0, height = 0 }: FileAnnotationContext['location']): Spot {
  return { x, y, width, height }
}

const WEB_CITATION = /\ue200[^\ue201]*\ue201/g

export function clipText(value: string, max: number): string {
  const chars = Array.from(value.replace(/\s+/g, ' ').trim())
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}

export function flattenLine(source: string, max: number): string {
  const flat = source
    .replace(WEB_CITATION, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*>+\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\s+#+\s*$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/(?<![\w])_(.+?)_(?![\w])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.?!。！？…]+$/, '')
  return clipText(flat, max)
}

export function firstSentence(source: string, max: number): string {
  const first = source.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0) ?? ''
  const line = flattenLine(first, Number.POSITIVE_INFINITY)
  const sentence = /^(.+?(?:[.!?](?=\s|$)|[。！？]))/.exec(line)
  return flattenLine(sentence ? sentence[1] : line, max)
}

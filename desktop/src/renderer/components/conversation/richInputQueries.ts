interface ComposerTrigger {
  trigger: '/' | '$' | '@'
  query: string
  start: number
  end: number
}

export function parseAtQuery(before: string): ComposerTrigger | null {
  const match = /(?:^|[\s\uFFFC])@([^\s@\uFFFC]*)$/.exec(before)
  if (!match) return null
  const end = before.length
  return { trigger: '@', query: match[1], start: end - match[1].length - 1, end }
}

function inMarkdownCode(before: string): boolean {
  if (!before.includes('`') && !before.includes('~~~')) return false
  let fence = ''
  let inline = 0
  for (const line of before.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
      continue
    }
    if (marker) {
      fence = marker[1]
      continue
    }
    inline = 0
    for (const ticks of line.matchAll(/(?<!\\)`+/g)) {
      if (!inline) inline = ticks[0].length
      else if (inline === ticks[0].length) inline = 0
    }
  }
  return !!fence || inline > 0
}

export function parseComposerTrigger(before: string): ComposerTrigger | null {
  const at = parseAtQuery(before)
  if (at) return at
  const offset = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\uFFFC')) + 1
  const line = before.slice(offset)
  let start = -1
  for (const match of line.matchAll(/(?:^|\s)[/$]|[([{]\$/g)) {
    start = offset + match.index + match[0].length - 1
  }
  if (start < 0) return null
  const trigger = before[start] === '/' ? '/' : '$'
  const query = before.slice(start + 1).replace(/\u00a0/g, ' ')
  if (/^\s/.test(query)) return null
  if (trigger === '/' && /[^\p{L}\p{N}\p{M}.:_/\\ -]/u.test(query)) return null
  if (trigger === '$' && (query.includes('$') || /^[.,]?\d[\d.,]*\s*$/.test(query))) return null
  if (inMarkdownCode(before)) return null
  return { trigger, query, start, end: before.length }
}

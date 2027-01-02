const MAX_PREVIEW_CHARS = 200

export function notificationPreview(text: string | null | undefined): string {
  const source = text ?? ''
  const plain = plainText(source.replace(/```[\s\S]*?(?:```|$)/g, ' ')) || plainText(source.replace(/```(?:\w*$)?/gm, ' '))
  const characters = [...plain]
  return characters.length > MAX_PREVIEW_CHARS ? `${characters.slice(0, MAX_PREVIEW_CHARS - 1).join('')}…` : plain
}

function plainText(markdown: string): string {
  return markdown
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

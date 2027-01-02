const MAX_PREVIEW_CHARS = 200

export function notificationPreview(text: string | null | undefined): string {
  const plain = (text ?? '')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const characters = [...plain]
  return characters.length > MAX_PREVIEW_CHARS ? `${characters.slice(0, MAX_PREVIEW_CHARS - 1).join('')}…` : plain
}

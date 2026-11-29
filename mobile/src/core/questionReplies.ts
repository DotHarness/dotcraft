const REPLY_OPEN = '<send_user_message_question_reply>'
const REPLY_CLOSE = '</send_user_message_question_reply>'

export function questionReplyText(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith(REPLY_OPEN) || !trimmed.endsWith(REPLY_CLOSE)) return null
  try {
    const value: unknown = JSON.parse(trimmed.slice(REPLY_OPEN.length, -REPLY_CLOSE.length))
    if (!Array.isArray(value)) return null
    const lines = value.map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const { question, answer } = entry as Record<string, unknown>
      return typeof question === 'string' && typeof answer === 'string' ? `${question} ${answer}` : null
    })
    return lines.length > 0 && lines.every((line) => line != null) ? lines.join('\n\n') : null
  } catch {
    return null
  }
}

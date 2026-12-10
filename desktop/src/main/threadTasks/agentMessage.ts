import { randomUUID } from 'node:crypto'
import senderNote from '../prompts/senderNote.md?raw'

export function agentMessageInput(text: string) {
  return [
    { type: 'contextRef', context: { id: randomUUID(), kind: 'threadReferences', text: senderNote.trimEnd() } },
    { type: 'text', text }
  ]
}

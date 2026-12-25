import type { MessageKey } from './locales'

export interface TextContextMenuRequest {
  x: number
  y: number
  selectionText: string
  editable?: boolean
}

export type TextMenuCommand = 'searchGoogle' | 'cut' | 'copy' | 'paste' | 'selectAll'

interface TextMenuItem {
  command: TextMenuCommand
  labelKey: MessageKey
  accelerator?: string
  enabled: boolean
}

type TextMenuEntry = TextMenuItem | 'separator'

export function textMenuEntries(
  { selectionText, editable }: Pick<TextContextMenuRequest, 'selectionText' | 'editable'>,
  platform: string,
): TextMenuEntry[] {
  const selected = selectionText.length > 0
  const entries: TextMenuEntry[] = []
  if (selected) {
    entries.push({ command: 'searchGoogle', labelKey: 'conversation.selection.searchGoogle', enabled: true }, 'separator')
  }
  if (editable) {
    entries.push({ command: 'cut', labelKey: 'conversation.selection.cut', accelerator: 'CmdOrCtrl+X', enabled: selected })
  }
  if (editable || selected) {
    entries.push({ command: 'copy', labelKey: 'conversation.selection.copy', accelerator: 'CmdOrCtrl+C', enabled: selected })
  }
  if (editable) {
    entries.push({ command: 'paste', labelKey: 'conversation.selection.paste', accelerator: 'CmdOrCtrl+V', enabled: true })
  }
  if (platform !== 'darwin') {
    entries.push({ command: 'selectAll', labelKey: 'conversation.selection.selectAll', accelerator: 'CmdOrCtrl+A', enabled: true })
  }
  return entries
}

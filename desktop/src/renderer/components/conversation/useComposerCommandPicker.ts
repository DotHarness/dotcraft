import { useState, type RefObject } from 'react'
import type { RichInputAreaHandle } from './RichInputArea'

export function useComposerCommandPicker(editor: RefObject<RichInputAreaHandle | null>) {
  const [slashQuery, handleSlashQuery] = useState<string | null>(null)
  const [commandQuery, handleCommandQuery] = useState<string | null>(null)
  const [skillQuery, handleSkillQuery] = useState<string | null>(null)
  const queryText = commandQuery ?? (slashQuery === null ? null : '/' + slashQuery)
  const hasOtherText = queryText !== null && editor.current?.getText().trim().replace(/\u00a0/g, ' ') !== queryText.trim()

  function dismissCommand(): void {
    if (commandQuery !== null) editor.current?.endCommandQuery()
    else handleSlashQuery(null)
  }

  function toggleCommands(visible: boolean): void {
    if (visible) dismissCommand()
    else editor.current?.beginCommandQuery()
  }

  return {
    slashQuery,
    commandQuery,
    skillQuery,
    hasOtherText,
    handleSlashQuery,
    handleCommandQuery,
    handleSkillQuery,
    dismissCommand,
    toggleCommands
  }
}

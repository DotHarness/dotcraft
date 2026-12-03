import type { DesktopPluginAssistantMessageModel } from '@dotcraft/plugin'
import { useComposerContextStore } from '../../stores/composerContextStore'
import { useSideChatStore } from '../../stores/sideChatStore'
import { useThreadStore } from '../../stores/threadStore'
import { findSideChat } from '../../utils/sideChat'
import { focusComposer, prefillComposer } from './composerFocus'

/** The prompt goes in the Composer when it is empty and onto the annotation otherwise, so it is never dropped. */
export function quoteMessageInComposer(message: DesktopPluginAssistantMessageModel, prompt = ''): void {
  const sideChat = findSideChat(useSideChatStore.getState().chats, message.threadId)
  const composerKey = sideChat?.key ?? message.threadId
  const open = !sideChat && useThreadStore.getState().activeThreadId === message.threadId
  const prefilled = open && prefillComposer(prompt)
  useComposerContextStore.getState().addContext(composerKey, {
    kind: 'responseAnnotation',
    id: `quote:${message.id}`,
    threadId: message.threadId,
    turnId: message.turnId,
    itemId: message.id,
    selectedText: message.text,
    comment: prefilled ? '' : prompt
  })
  if (sideChat) useSideChatStore.getState().requestFocus(sideChat.key)
  else if (open && !prefilled) focusComposer()
}

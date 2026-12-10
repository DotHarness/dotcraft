import type { DesktopPluginLinkedChat } from '@dotcraft/plugin'
import { normalizeLocale, translate } from '../../shared/locales'
import type { LinkedChatSummary } from '../../shared/linkedChats'
import { findConductor } from '../components/conductor/conductorThread'
import { openFollowedChat } from '../components/conductor/followedChats'
import { openThread } from '../components/sidebar/projectConnectionActions'
import { trackLinkedChats, useLinkedChatsStore } from '../stores/linkedChatsStore'

const NO_LINKED_CHATS: readonly DesktopPluginLinkedChat[] = []
const snapshots = new WeakMap<readonly LinkedChatSummary[], readonly DesktopPluginLinkedChat[]>()

function toDesktopPluginLinkedChat(parentThreadId: string, chat: LinkedChatSummary): DesktopPluginLinkedChat {
  return {
    parentThreadId,
    threadId: chat.threadId,
    projectId: chat.projectId,
    projectName: chat.projectName,
    workspacePath: chat.workspacePath,
    title: chat.title,
    status: chat.status
  }
}

export function listDesktopPluginLinkedChats(parentThreadId: string): readonly DesktopPluginLinkedChat[] {
  const chats = useLinkedChatsStore.getState().byParent[parentThreadId]
  if (!chats || chats.length === 0) return NO_LINKED_CHATS
  let snapshot = snapshots.get(chats)
  if (!snapshot) {
    snapshot = chats.map((chat) => toDesktopPluginLinkedChat(parentThreadId, chat))
    snapshots.set(chats, snapshot)
  }
  return snapshot
}

function sameLinkedChats(a: readonly DesktopPluginLinkedChat[], b: readonly DesktopPluginLinkedChat[]): boolean {
  return a.length === b.length && a.every((entry, index) => {
    const other = b[index]
    return entry.threadId === other.threadId
      && entry.projectId === other.projectId
      && entry.projectName === other.projectName
      && entry.workspacePath === other.workspacePath
      && entry.title === other.title
      && entry.status === other.status
  })
}

export function onDesktopPluginLinkedChatsChange(
  parentThreadId: string,
  listener: (chats: readonly DesktopPluginLinkedChat[]) => void
): () => void {
  let current = listDesktopPluginLinkedChats(parentThreadId)
  const stopTracking = trackLinkedChats(parentThreadId)
  const stopStore = useLinkedChatsStore.subscribe((state, previous) => {
    if (state.byParent[parentThreadId] === previous.byParent[parentThreadId]) return
    const next = listDesktopPluginLinkedChats(parentThreadId)
    if (sameLinkedChats(current, next)) return
    current = next
    listener(next)
  })
  return () => {
    stopStore()
    stopTracking()
  }
}

export function openDesktopPluginLinkedChat(parentThreadId: string, chatThreadId: string): void {
  const chat = useLinkedChatsStore.getState().byParent[parentThreadId]?.find((entry) => entry.threadId === chatThreadId)
  if (!chat) return
  if (findConductor()?.threadId === parentThreadId) {
    const locale = normalizeLocale(document.documentElement.lang)
    openFollowedChat(parentThreadId, chat, (key, vars) => translate(locale, key as never, vars))
    return
  }
  void openThread(chat.threadId, chat.projectId)
}

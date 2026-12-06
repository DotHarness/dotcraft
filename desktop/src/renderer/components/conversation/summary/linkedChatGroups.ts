import type { LinkedChatStatus, LinkedChatSummary } from '../../../../shared/linkedChats'

export const LINKED_CHAT_GROUPS = [
  { key: 'chats-needs-you', title: 'summary.chats.needsYou', statuses: ['waitingForInput'] },
  { key: 'chats-in-progress', title: 'summary.chats.inProgress', statuses: ['running', 'idle'] },
  { key: 'chats-done', title: 'summary.chats.done', statuses: ['completed', 'failed', 'stopped'] }
] as const satisfies ReadonlyArray<{ key: string; title: string; statuses: readonly LinkedChatStatus[] }>

export type LinkedChatGroup = (typeof LINKED_CHAT_GROUPS)[number]

export function groupLinkedChats(
  chats: readonly LinkedChatSummary[]
): Array<{ group: LinkedChatGroup; chats: LinkedChatSummary[] }> {
  const sorted = [...chats].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return LINKED_CHAT_GROUPS
    .map((group) => ({
      group,
      chats: sorted.filter((chat) => (group.statuses as readonly LinkedChatStatus[]).includes(chat.status))
    }))
    .filter(({ chats: rows }) => rows.length > 0)
}

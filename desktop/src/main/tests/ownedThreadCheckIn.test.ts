import { describe, expect, it, vi } from 'vitest'
import { formatOwnedNotificationPreview, observeOwnedThreadNotification } from '../threadTasks/ownedThreadCheckIn'
import type { DesktopWindowRuntime } from '../windows/windowRuntime'
import type { WorkspaceConnectionEntry } from '../windows/windowTypes'

describe('ownedThreadCheckIn', () => {
  it('strips markdown formatting and truncates notification previews', () => {
    expect(formatOwnedNotificationPreview('**Build** passed ```ts\nok\n```')).toBe('Build passed')
    expect(formatOwnedNotificationPreview('a'.repeat(200)).length).toBe(160)
  })

  it.each([
    { name: 'marks a silent report read', reply: 'DONT_NOTIFY', firstUnread: 'report', marksRead: true },
    { name: 'keeps an earlier unseen reply unread', reply: 'DONT_NOTIFY', firstUnread: 'earlier', marksRead: false },
    { name: 'keeps a report with news unread', reply: 'The build is fixed.', firstUnread: 'report', marksRead: false }
  ])('$name', async ({ reply, firstUnread, marksRead }) => {
    const sendRequest = vi.fn(async (method: string, _params?: unknown) => {
      if (method === 'thread/turns/list') {
        return { data: [{ id: 'report', items: [{ type: 'agentMessage', payload: { text: reply, phase: 'final_answer' } }] }] }
      }
      if (method === 'thread/read') return { thread: { readState: { revision: 'r1', firstUnread: { type: 'turn', turnId: firstUnread } } } }
      return {}
    })
    const ctx = {
      mainWindow: null,
      app: { ownedThreads: { findByThreadId: () => ({ threadId: 'conductor', title: 'Conductor', silentReplyToken: 'DONT_NOTIFY' }) } }
    } as unknown as DesktopWindowRuntime

    observeOwnedThreadNotification(ctx, { client: { sendRequest } } as unknown as WorkspaceConnectionEntry, 'turn/completed',
      { threadId: 'conductor', turn: { id: 'report', status: 'completed' } })
    await new Promise((resolve) => setTimeout(resolve))

    expect(sendRequest.mock.calls.filter(([method]) => method === 'thread/readState/update')).toHaveLength(marksRead ? 1 : 0)
  })
})

import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { createDesktopNotification, withdrawChatNotification } from '../desktopNotification'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Notification: class extends EventEmitter {
      static isSupported = () => true
      close = vi.fn()
    }
  }
})

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => Object.defineProperty(process, 'platform', platform))

function notify(threadId: string, until: 'answered' | 'nextTurn' = 'nextTurn') {
  const activation = { open: vi.fn(), url: `dotcraft://workspace/open?path=%2Fone&threadId=${threadId}` }
  return createDesktopNotification({ title: threadId }, activation, { threadId, until }) as unknown as
    EventEmitter & { close: ReturnType<typeof vi.fn> }
}

it.each(['win32', 'darwin'])('keeps one notification per chat and withdraws it on %s', (name) => {
  Object.defineProperty(process, 'platform', { ...platform, value: name })
  const first = notify('a')
  const other = notify('b')
  const second = notify('a')
  expect(first.close).toHaveBeenCalledOnce()
  expect(other.close).not.toHaveBeenCalled()

  withdrawChatNotification('a', (until) => until === 'answered')
  expect(second.close).not.toHaveBeenCalled()
  second.emit('close', { reason: 'timedOut' })
  withdrawChatNotification('a')
  expect(second.close).toHaveBeenCalledOnce()

  other.emit('close', { reason: 'userCanceled' })
  withdrawChatNotification('b')
  expect(other.close).not.toHaveBeenCalled()
})

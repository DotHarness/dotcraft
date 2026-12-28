import { afterEach, describe, expect, it } from 'vitest'
import { createStudio } from '../demo/seed'
import { createHarness, waitFor, type Harness } from '../test/harness'
import { isLive } from './chatState'
import { runningChats, stateOf } from './state'

const harnesses: Harness[] = []
const SETTLE_MS = 500

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.session.dispose()
})

async function onHome() {
  const computer = createStudio(new Date())
  const harness = createHarness([computer])
  harnesses.push(harness)
  const state = () => harness.computerState()
  await harness.session.boot()
  await waitFor(() => state().link === 'online' && !state().syncing)
  const newest = runningChats(state()).filter((chat) => !chat.archived).slice(0, 5)
  const settled = async () => {
    harness.timers.fire(SETTLE_MS)
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  const reads = () => computer.calls.filter((call) => call.method === 'thread/turns/list').map((call) => call.params.threadId)
  const items = (key: string) => state().details[key]?.history.items.length ?? 0
  harness.link().browseChats(true)
  return { computer, harness, state, newest, settled, reads, items }
}

describe('reading chats ahead', () => {
  it('reads the five newest chats once without resuming them', async () => {
    const { computer, state, newest, settled, reads, items } = await onHome()
    expect(reads()).toEqual([])
    await settled()
    expect(reads()).toEqual(newest.map((chat) => chat.threadId))
    expect(newest.every((chat) => items(chat.key) > 0 && state().details[chat.key].loading)).toBe(true)
    expect(computer.calls.some((call) => call.method === 'thread/resume')).toBe(false)
    await settled()
    expect(reads()).toHaveLength(5)
  })

  it('shows what it read while the opened chat resumes', async () => {
    const { computer, harness, state, newest, settled, items } = await onHome()
    await settled()
    const { key } = newest[0]
    harness.link().browseChats(false)
    harness.link().openChat(key)
    expect(state().details[key].loading).toBe(true)
    expect(items(key)).toBeGreaterThan(0)
    await waitFor(() => state().details[key].loading === false)
    expect(computer.calls.filter((call) => call.method === 'thread/resume')).toHaveLength(1)
  })

  it('reads a finished chat again when it changes, until it is opened', async () => {
    const { harness, state, newest, settled, reads } = await onHome()
    await settled()
    const chat = newest.find((entry) => !isLive(stateOf(entry)))!
    const change = (minutes: number) =>
      harness.link().store.dispatch({
        type: 'chatPatched',
        key: chat.key,
        patch: { updatedAt: new Date(Date.now() + minutes * 60_000).toISOString() },
      })
    change(1)
    await settled()
    expect(reads().slice(5)).toEqual([chat.threadId])
    harness.link().openChat(chat.key)
    await waitFor(() => state().details[chat.key].loading === false)
    harness.link().closeChat(chat.key)
    const before = reads().length
    change(2)
    await settled()
    expect(reads().slice(before)).not.toContain(chat.threadId)
  })

  it('stops when Home is left before the lists settle', async () => {
    const { harness, settled, reads } = await onHome()
    harness.link().browseChats(false)
    await settled()
    expect(reads()).toEqual([])
  })

  it('does not repeat a failed read until the computer reconnects', async () => {
    const { computer, harness, state, newest, settled, reads, items } = await onHome()
    computer.failingMethods.add('thread/turns/list')
    await settled()
    await settled()
    expect(reads()).toHaveLength(5)
    computer.failingMethods.clear()
    computer.dropConnections()
    await waitFor(() => state().link !== 'online')
    harness.link().restart()
    await waitFor(() => state().link === 'online' && !state().syncing)
    await settled()
    expect(newest.every((chat) => items(chat.key) > 0)).toBe(true)
  })
})

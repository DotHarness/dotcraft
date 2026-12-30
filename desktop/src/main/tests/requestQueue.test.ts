import { expect, it, vi } from 'vitest'
import { ClientRequestQueue } from '../requestQueue'

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

it('holds plugin interface downloads until pending turns and reads finish', async () => {
  const queue = new ClientRequestQueue()
  const resume = pending<string>()
  const read = pending<string>()
  const resumed = queue.enqueue('thread/resume', { threadId: 'a' }, () => resume.promise)
  const history = queue.enqueue('thread/read', { threadId: 'a' }, () => read.promise)
  const download = vi.fn(async () => 'chunk')
  const chunk = queue.enqueue('plugin/desktop/read', { offset: 0 }, download)

  resume.resolve('resumed')
  await resumed
  expect(download).not.toHaveBeenCalled()

  read.resolve('history')
  await history
  await expect(chunk).resolves.toBe('chunk')
})

it('keeps sharing in-flight reads while an interface downloads', async () => {
  const queue = new ClientRequestQueue()
  const list = pending<string>()
  const dispatch = vi.fn(() => list.promise)
  const first = queue.enqueue('plugin/list', {}, dispatch)
  const chunk = queue.enqueue('plugin/desktop/read', { offset: 0 }, async () => 'chunk')
  const second = queue.enqueue('plugin/list', {}, dispatch)

  list.resolve('plugins')
  await expect(Promise.all([first, second, chunk])).resolves.toEqual(['plugins', 'plugins', 'chunk'])
  expect(dispatch).toHaveBeenCalledOnce()
})

it('starts a download after a bounded wait when reads never pause', async () => {
  vi.useFakeTimers()
  try {
    const queue = new ClientRequestQueue()
    void queue.enqueue('thread/read', { threadId: 'a' }, () => new Promise(() => {}), { timeoutMs: null })
    const download = vi.fn(async () => 'chunk')
    const chunk = queue.enqueue('plugin/desktop/read', { offset: 0 }, download)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(download).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(chunk).resolves.toBe('chunk')
  } finally {
    vi.useRealTimers()
  }
})

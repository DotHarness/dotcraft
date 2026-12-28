import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserHistory } from '../browserHistory'

let directory: string
let path: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'browser-history-'))
  path = join(directory, 'history.json')
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(directory, { recursive: true, force: true })
})

describe('BrowserHistory', () => {
  it('keeps web visits newest first across restarts and never stores credentials', () => {
    const history = new BrowserHistory(path)
    history.record('https://user:secret@example.com/a', 'First', false)
    history.record('about:blank', '', false)
    history.record('dotcraft-viewer://workspace/C%3A/page.html', 'Local', false)
    const second = history.record('https://example.com/b', '', true)!
    history.update(second, { title: 'Second' })
    history.save()

    expect(new BrowserHistory(path).list()).toMatchObject([
      { url: 'https://example.com/b', title: 'Second', agent: true },
      { url: 'https://example.com/a', title: 'First', agent: false }
    ])
  })

  it('starts empty when the stored file is damaged', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    writeFileSync(path, '[{"id":')
    expect(new BrowserHistory(path).list()).toEqual([])
    warn.mockRestore()
  })

  it('suggests each page once, matching every word and ranking host matches before frequent pages', () => {
    const history = new BrowserHistory(path)
    history.record('https://news.test/?about=docs', 'Weekly', false)
    history.record('https://news.test/?about=docs', 'Weekly', false)
    history.record('https://docs.test/guide', 'Guide', false)
    const urls = (query: string, limit = 6) => history.suggest(query, limit).map(visit => visit.url)

    expect(urls('docs')).toEqual(['https://docs.test/guide', 'https://news.test/?about=docs'])
    expect(urls('GUIDE docs')).toEqual(['https://docs.test/guide'])
    expect(urls('docs missing')).toEqual([])
    expect(urls('')).toEqual(['https://docs.test/guide', 'https://news.test/?about=docs'])
    expect(urls('', 1)).toHaveLength(1)
  })

  it('removes one visit, every visit to an address, or everything, and keeps the removal on disk', () => {
    const history = new BrowserHistory(path)
    const first = history.record('https://a.test/', 'A', false)!
    history.record('https://a.test/', 'A', false)
    history.record('https://b.test/', 'B', false)
    history.record('https://b.test/', 'B', false)
    const stored = () => new BrowserHistory(path).list().map(visit => visit.url)

    history.remove({ id: first })
    expect(stored()).toEqual(['https://b.test/', 'https://b.test/', 'https://a.test/'])
    history.remove({ url: 'https://b.test/' })
    expect(stored()).toEqual(['https://a.test/'])
    history.remove()
    expect(stored()).toEqual([])
  })
})

import { expect, it, vi } from 'vitest'
import { BROWSER_USE_OPEN_CHANNEL } from '../../shared/viewer/types'
import { openDevServerPreview } from '../devServers/openDevServerPreview'
import type { BrowserSnapshot } from '../viewerBrowser'

function makeWindow() {
  const send = vi.fn()
  const owner = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send }
  } as unknown as Electron.BrowserWindow
  return { owner, send }
}

function makeBrowser(tabs: BrowserSnapshot[] = [], liveUrl?: string) {
  return {
    listAutomationTargetTabs: vi.fn(() => tabs),
    createTab: vi.fn(async (_win, params) => ({
      tabId: params.tabId,
      threadId: params.threadId,
      projectKey: params.projectKey,
      browserStorageId: params.browserStorageId,
      suspended: false,
      currentUrl: params.initialUrl ?? 'about:blank',
      title: 'DotCraft Browser',
      canGoBack: false,
      canGoForward: false,
      loading: false
    })),
    getTabWebContents: vi.fn(() => (liveUrl === undefined ? null : { getURL: () => liveUrl } as Electron.WebContents)),
    navigate: vi.fn(async () => {})
  }
}

it('creates a background tab without opening the detail panel when no tab exists', async () => {
  const { owner, send } = makeWindow()
  const browser = makeBrowser()

  await openDevServerPreview(owner, '/work/app', '/work/app', {
    threadId: 'thread-1',
    name: 'Web preview',
    url: 'http://localhost:5173'
  }, browser)

  expect(send).toHaveBeenCalledOnce()
  const [channel, payload] = send.mock.calls[0]
  expect(channel).toBe(BROWSER_USE_OPEN_CHANNEL)
  expect(payload).toMatchObject({
    threadId: 'thread-1',
    initialUrl: 'http://localhost:5173',
    title: 'Web preview',
    focusMode: 'none'
  })
  expect(browser.createTab).toHaveBeenCalledExactlyOnceWith(owner, expect.objectContaining({
    tabId: payload.tabId,
    browserStorageId: payload.browserStorageId,
    threadId: 'thread-1',
    workspacePath: '/work/app',
    initialUrl: 'http://localhost:5173'
  }))
})

it('reuses a live matching tab without reloading healthy pages and reloads error pages', async () => {
  const existing: BrowserSnapshot = {
    tabId: 'tab-1',
    threadId: 'thread-1',
    projectKey: '/work/app',
    browserStorageId: 'browser:1',
    suspended: false,
    currentUrl: 'http://localhost:5173/dashboard',
    title: 'App preview',
    canGoBack: false,
    canGoForward: false,
    loading: false
  }
  const { owner, send } = makeWindow()
  const healthy = makeBrowser([existing], 'http://localhost:5173/dashboard')

  await openDevServerPreview(owner, '/work/app', '/work/app', {
    threadId: 'thread-1',
    name: 'Web preview',
    url: 'http://localhost:5173'
  }, healthy)

  expect(send).toHaveBeenCalledWith(BROWSER_USE_OPEN_CHANNEL, expect.objectContaining({
    tabId: 'tab-1',
    focusMode: 'none',
    reuseByUrl: true
  }))
  expect(healthy.createTab).not.toHaveBeenCalled()
  expect(healthy.navigate).not.toHaveBeenCalled()

  const errored = makeBrowser([existing], 'chrome-error://chromewebdata/')
  await openDevServerPreview(owner, '/work/app', '/work/app', {
    threadId: 'thread-1',
    name: 'Web preview',
    url: 'http://localhost:5173'
  }, errored)
  expect(errored.navigate).toHaveBeenCalledExactlyOnceWith(owner, { tabId: 'tab-1', url: 'http://localhost:5173' })
})

it('wakes a suspended matching tab in the background without opening the panel', async () => {
  const suspended: BrowserSnapshot = {
    tabId: 'tab-2',
    threadId: 'thread-1',
    projectKey: '/work/app',
    browserStorageId: 'browser:2',
    suspended: true,
    currentUrl: 'http://localhost:5173/',
    title: 'DotCraft Browser',
    canGoBack: false,
    canGoForward: false,
    loading: false
  }
  const { owner, send } = makeWindow()
  const browser = makeBrowser([suspended])

  await openDevServerPreview(owner, '/work/app', '/work/app', {
    threadId: 'thread-1',
    name: 'Web preview',
    url: 'http://localhost:5173'
  }, browser)

  expect(send).toHaveBeenCalledWith(BROWSER_USE_OPEN_CHANNEL, expect.objectContaining({
    tabId: 'tab-2',
    focusMode: 'none',
    reuseByUrl: true
  }))
  expect(browser.createTab).toHaveBeenCalledExactlyOnceWith(owner, expect.objectContaining({
    tabId: 'tab-2',
    browserStorageId: 'browser:2',
    workspacePath: '/work/app',
    initialUrl: 'http://localhost:5173'
  }))
})

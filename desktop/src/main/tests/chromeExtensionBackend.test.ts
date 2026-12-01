import { describe, expect, it } from 'vitest'
import { EDGE_USER_AGENT, createFakeExtensionBackend, session } from './helpers/fakeChromeExtension'

const USER_TABS = [
  { id: 1, windowId: 1, url: 'https://mail.example.test/inbox', title: 'Inbox', active: true },
  { id: 2, windowId: 1, url: 'https://docs.example.test/', title: 'Docs' },
  { id: 3, windowId: 1, url: 'chrome://settings/', title: 'Settings' }
]

function hang() {
  let resolve!: (value: unknown) => void
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

describe('Chrome extension backend', () => {
  it('reports a stable identity without session metadata and requires it for session commands', async () => {
    const fake = await createFakeExtensionBackend()

    const info = await fake.call(1, 'getInfo')
    const again = await fake.call(2, 'getInfo')

    expect(info).toMatchObject({ id: 'chrome', type: 'extension', family: 'chrome', name: 'Chrome', version: '0.3.0' })
    expect(info.metadata).not.toHaveProperty('dotcraftSessionId')
    expect(info.metadata.extensionInstanceId).toEqual(expect.any(String))
    expect(again.metadata.extensionInstanceId).toBe(info.metadata.extensionInstanceId)
    expect(fake.storage.get('extensionInstanceId')).toBe(info.metadata.extensionInstanceId)
    expect(await fake.call(1, 'ping')).toBe('pong')
    expect((await fake.request(1, 'getTabs', { turn_id: 'turn-1' })).error).toMatchObject({ code: -32002 })
  })

  it('identifies as Edge and keeps Edge internal and store pages out of reach', async () => {
    const fake = await createFakeExtensionBackend([
      { id: 1, windowId: 1, url: 'https://mail.example.test/inbox', title: 'Inbox' },
      { id: 2, windowId: 1, url: 'edge://settings/', title: 'Settings' },
      { id: 3, windowId: 1, url: 'https://microsoftedge.microsoft.com/addons/detail/example', title: 'Add-ons' }
    ], EDGE_USER_AGENT)
    const a = session('thread-a')

    const info = await fake.call(1, 'getInfo')
    const userTabs = await fake.call(1, 'getUserTabs', a)
    const tab = await fake.call(1, 'createTab', a)
    const internal = await fake.request(1, 'executeCdp', { ...a, target: { tabId: tab.id }, method: 'Page.navigate', commandParams: { url: 'edge://settings' } })
    const store = await fake.request(1, 'executeCdp', { ...a, target: { tabId: tab.id }, method: 'Page.navigate', commandParams: { url: 'https://microsoftedge.microsoft.com/addons' } })

    expect(info).toMatchObject({ id: 'edge', type: 'extension', family: 'edge', name: 'Edge' })
    expect(userTabs.map((entry: { id: number }) => entry.id)).toEqual([1])
    expect(internal.error).toMatchObject({ code: -32012 })
    expect(store.error).toMatchObject({ code: -32012 })
  })

  it('lists user tabs, applies typed marks at turn end, and closes or releases the rest', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const a = session('thread-a')

    const first = await fake.call(1, 'createTab', { ...a, url: 'https://example.test/' })
    const second = await fake.call(1, 'createTab', a)
    const userTabs = await fake.call(1, 'getUserTabs', a)
    await fake.call(1, 'claimUserTab', { ...a, tabId: 2 })
    await fake.call(1, 'executeUnhandledCommand', { ...a, type: 'tab_mark', tab_id: second.id, status: 'handoff' })

    expect(fake.chrome.tabs.create.mock.calls.map(([options]) => options.active)).toEqual([true, false])
    expect(fake.chrome.tabs.group).toHaveBeenCalledTimes(2)
    expect(userTabs.map((tab: { id: number }) => tab.id)).toEqual([1, 2])
    expect(userTabs[0]).toEqual({ id: 1, tabId: 1, url: 'https://mail.example.test/inbox', title: 'Inbox', loading: false, active: true })
    expect((await fake.call(1, 'getTabs', a)).map((tab: { id: number }) => tab.id)).toEqual([first.id, second.id, 2])

    await fake.call(1, 'turnEnded', a)

    expect(fake.tabs.has(first.id)).toBe(false)
    expect(fake.tabs.has(second.id)).toBe(true)
    expect(fake.tabs.has(2)).toBe(true)
    expect((await fake.call(1, 'getTabs', session('thread-a', 'turn-2'))).map((tab: { id: number }) => tab.id)).toEqual([second.id])

    await fake.call(1, 'turnEnded', session('thread-a', 'turn-2'))

    expect(fake.tabs.has(second.id)).toBe(false)
  })

  it('finalizes only turns that used the browser and releases deliverable tabs to the user', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const created = await fake.call(1, 'createTab', { ...session('thread-a'), url: 'https://example.test/' })
    await fake.call(1, 'executeUnhandledCommand', { ...session('thread-a'), type: 'tab_mark', tab_id: created.id, status: 'deliverable' })

    await fake.call(1, 'turnEnded', session('thread-a', 'turn-unused'))
    expect((await fake.call(1, 'getTabs', session('thread-a'))).map((tab: { id: number }) => tab.id)).toEqual([created.id])

    await fake.call(1, 'turnEnded', session('thread-a'))

    expect(fake.tabs.has(created.id)).toBe(true)
    expect(await fake.call(1, 'getTabs', session('thread-a', 'turn-2'))).toEqual([])
    expect((await fake.call(1, 'getUserTabs', session('thread-b'))).map((tab: { id: number }) => tab.id)).toContain(created.id)
  })

  it('closes every agent tab and releases claimed tabs when a SubAgent turn ends, regardless of marks', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const sub = session('sub-thread', 'turn-1', { is_subagent: true })
    const created = await fake.call(1, 'createTab', sub)
    await fake.call(1, 'getUserTabs', sub)
    await fake.call(1, 'claimUserTab', { ...sub, tabId: 1 })
    await fake.call(1, 'executeUnhandledCommand', { ...sub, type: 'tab_mark', tab_id: created.id, status: 'deliverable' })

    await fake.call(1, 'turnEnded', session('sub-thread'))

    expect(fake.chrome.tabs.create.mock.calls[0][0].active).toBe(false)
    expect(fake.tabs.has(created.id)).toBe(false)
    expect(fake.tabs.has(1)).toBe(true)
    expect(await fake.call(1, 'getTabs', session('sub-thread', 'turn-2'))).toEqual([])
  })

  it('lets one session control a tab at a time', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    await fake.call(1, 'getUserTabs', session('thread-a'))
    await fake.call(1, 'claimUserTab', { ...session('thread-a'), tabId: 1 })
    await fake.call(2, 'getUserTabs', session('thread-b'))

    const conflict = await fake.request(2, 'claimUserTab', { ...session('thread-b'), tabId: 1 })
    const unlisted = await fake.request(2, 'claimUserTab', { ...session('thread-b'), tabId: 3 })
    const foreign = await fake.request(2, 'executeCdp', { ...session('thread-b'), target: { tabId: 1 }, method: 'Runtime.evaluate' })

    expect(conflict.error).toMatchObject({ code: -32602, message: expect.stringMatching(/^InvalidArgument: .*another DotCraft session/) })
    expect(unlisted.error).toMatchObject({ code: -32602 })
    expect(foreign.error).toMatchObject({ code: -32014 })

    await fake.call(1, 'turnEnded', session('thread-a'))
    await fake.call(2, 'getUserTabs', session('thread-b'))
    expect(await fake.call(2, 'claimUserTab', { ...session('thread-b'), tabId: 1 })).toMatchObject({ id: 1, active: true })
  })

  it('routes results to the asking connection and CDP events to the connections that attached the tab', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    await fake.call(1, 'getUserTabs', session('thread-a'))
    await fake.call(1, 'claimUserTab', { ...session('thread-a'), tabId: 1 })
    await fake.call(2, 'getUserTabs', session('thread-b'))
    await fake.call(2, 'claimUserTab', { ...session('thread-b'), tabId: 2 })

    await fake.call(1, 'attach', { ...session('thread-a'), tabId: 1 })
    await fake.call(3, 'executeCdp', { ...session('thread-a'), target: { tabId: 1 }, method: 'Page.enable' })
    await fake.call(2, 'executeCdp', { ...session('thread-b'), target: { tabId: 2 }, method: 'Page.enable' })
    fake.chrome.debugger.onEvent.fire({ tabId: 1 }, 'Page.loadEventFired', { timestamp: 1 })
    fake.chrome.debugger.onEvent.fire({ tabId: 2, sessionId: 'frame-1' }, 'Runtime.consoleAPICalled', { type: 'log' })

    const responses = fake.sent.filter((envelope) => envelope.message.id !== undefined)
    expect(new Set(responses.map((envelope) => envelope.connection))).toEqual(new Set([1, 2, 3]))
    expect(fake.events(1)).toEqual([{ source: { tabId: 1 }, method: 'Page.loadEventFired', params: { timestamp: 1 } }])
    expect(fake.events(3)).toEqual(fake.events(1))
    expect(fake.events(2)).toEqual([{ source: { tabId: 2, sessionId: 'frame-1' }, method: 'Runtime.consoleAPICalled', params: { type: 'log' } }])
  })

  it('cancels a closed connection\'s pending commands without blocking the tab for other connections', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const a = session('thread-a')
    await fake.call(1, 'getUserTabs', a)
    await fake.call(1, 'claimUserTab', { ...a, tabId: 1 })
    const stuck = hang()
    fake.setCdp((_target, method) => method === 'Runtime.evaluate' ? stuck.promise : {})

    void fake.request(1, 'executeCdp', { ...a, target: { tabId: 1 }, method: 'Runtime.evaluate' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    fake.backend.handleNativeMessage({ connection: 1, closed: true })
    const sentToClosed = fake.sent.filter((envelope) => envelope.connection === 1).length
    const next = await fake.call(2, 'executeCdp', { ...a, target: { tabId: 1 }, method: 'Page.enable' })
    stuck.resolve({ result: { value: 1 } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    fake.chrome.debugger.onEvent.fire({ tabId: 1 }, 'Page.loadEventFired', {})

    expect(next).toEqual({})
    expect(fake.sent.filter((envelope) => envelope.connection === 1)).toHaveLength(sentToClosed)
    expect(fake.events(2)).toHaveLength(1)
  })

  it('fails in-flight commands with CommandCancelled when the user stops the debugging banner', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const a = session('thread-a')
    await fake.call(1, 'getUserTabs', a)
    await fake.call(1, 'claimUserTab', { ...a, tabId: 1 })
    const stuck = hang()
    fake.setCdp((_target, method) => method === 'Runtime.evaluate' ? stuck.promise : {})

    const pending = fake.request(1, 'executeCdp', { ...a, target: { tabId: 1 }, method: 'Runtime.evaluate' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    fake.attached.delete(1)
    fake.chrome.debugger.onDetach.fire({ tabId: 1 }, 'canceled_by_user')

    expect((await pending).error).toMatchObject({ code: -32011, message: 'CommandCancelled: Browser control was stopped in Chrome.' })
    expect(fake.events(1)).toContainEqual({ source: { tabId: 1 }, method: 'Inspector.detached', params: { reason: 'canceled_by_user' } })

    await fake.call(1, 'executeCdp', { ...a, target: { tabId: 1 }, method: 'Page.enable' })
    expect(fake.chrome.debugger.attach).toHaveBeenCalledTimes(2)
  })

  it('reports CommandCancelled when the command rejects before the user-cancel detach arrives', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const a = session('thread-a')
    await fake.call(1, 'getUserTabs', a)
    await fake.call(1, 'claimUserTab', { ...a, tabId: 1 })
    fake.setCdp((_target, method) => {
      if (method !== 'Runtime.evaluate') return {}
      fake.attached.delete(1)
      setTimeout(() => fake.chrome.debugger.onDetach.fire({ tabId: 1 }, 'canceled_by_user'), 5)
      throw new Error('Detached while handling command.')
    })

    const result = await fake.request(1, 'executeCdp', { ...a, target: { tabId: 1 }, method: 'Runtime.evaluate' })

    expect(result.error).toMatchObject({ code: -32011 })
    expect(fake.events(1)).toContainEqual({ source: { tabId: 1 }, method: 'Inspector.detached', params: { reason: 'canceled_by_user' } })
  })

  it('detects a Chromium error page when reloading a tab the page engine has not prepared', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const a = session('thread-a')
    await fake.call(1, 'getUserTabs', a)
    await fake.call(1, 'claimUserTab', { ...a, tabId: 1 })
    let pageEvents = false
    fake.setCdp((target, method) => {
      if (method === 'Page.enable') pageEvents = true
      if (method === 'Page.reload' && pageEvents) {
        fake.chrome.debugger.onEvent.fire({ tabId: target.tabId }, 'Page.frameNavigated', {
          frame: { id: 'main', url: 'chrome-error://chromewebdata/', unreachableUrl: 'https://offline.example.test/' }
        })
      }
      return {}
    })

    const reloaded = await fake.request(1, 'executeUnhandledCommand', { ...a, type: 'navigate_tab_reload', tab_id: 1 })

    expect(reloaded.error).toMatchObject({ code: -32012, data: { validatedURL: 'https://offline.example.test/' } })
  })

  it('releases every tab and forgets sessions when the native port closes', async () => {
    const fake = await createFakeExtensionBackend(USER_TABS)
    const a = session('thread-a')
    const created = await fake.call(1, 'createTab', { ...a, url: 'https://example.test/' })
    await fake.call(1, 'getUserTabs', a)
    await fake.call(1, 'claimUserTab', { ...a, tabId: 1 })
    await fake.call(1, 'executeCdp', { ...a, target: { tabId: 1 }, method: 'Page.enable', commandParams: {} })

    await fake.backend.reset()

    expect(fake.attached.size).toBe(0)
    expect(fake.overlayMessages.at(-1)?.message).toMatchObject({ action: 'state', active: false })
    expect(fake.tabs.has(created.id)).toBe(true)
    expect(await fake.call(2, 'getTabs', a)).toEqual([])
    await fake.call(2, 'getUserTabs', session('thread-b'))
    expect(await fake.call(2, 'claimUserTab', { ...session('thread-b'), tabId: 1 })).toMatchObject({ id: 1 })
  })

  it('reports navigation failures and rejects schemes the extension cannot drive', async () => {
    const fake = await createFakeExtensionBackend()
    const a = session('thread-a')
    const tab = await fake.call(1, 'createTab', a)
    fake.setCdp((_target, method) => method === 'Page.navigate' ? { errorText: 'net::ERR_NAME_NOT_RESOLVED' } : {})

    const failed = await fake.request(1, 'executeCdp', { ...a, target: { tabId: tab.id }, method: 'Page.navigate', commandParams: { url: 'missing.example.test' } })
    const state = await fake.call(1, 'executeUnhandledCommand', { ...a, type: 'tab_state', tab_id: tab.id })
    const blocked = await fake.request(1, 'executeCdp', { ...a, target: { tabId: tab.id }, method: 'Page.navigate', commandParams: { url: 'chrome://settings' } })
    const unsupported = await fake.request(1, 'executeUnhandledCommand', { ...a, type: 'tab_screenshot', tab_id: tab.id })

    expect(failed.error).toMatchObject({ code: -32012, data: { validatedURL: 'https://missing.example.test/' } })
    expect(state.navigationFailure).toMatchObject({ errorDescription: 'net::ERR_NAME_NOT_RESOLVED' })
    expect(fake.events(1).map((event) => event.method)).toContain('Page.navigationBlocked')
    expect(blocked.error).toMatchObject({ code: -32012 })
    expect(unsupported.error).toMatchObject({ code: -32004 })
  })
})

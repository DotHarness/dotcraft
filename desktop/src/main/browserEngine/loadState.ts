import { navigationFailureError, type NavigationFailureData, type PageTab, type TabSnapshot } from './pageTab'

type LoadState = 'commit' | 'domcontentloaded' | 'load' | 'networkidle'

const MAX_WAIT_MS = 120_000
const NETWORK_IDLE_QUIET_MS = 500
const POLL_INTERVAL_MS = 100
const SCRIPT_READY_EVENTS = new Set(['Page.domContentEventFired', 'Page.loadEventFired'])
const LOAD_EVENTS = new Set(['Page.loadEventFired'])
const COMMIT_EVENTS = new Set(['Page.frameStartedLoading', 'Page.frameNavigated'])

interface ReadinessState {
  url: string
  title: string
  readyState: string
  hasBody: boolean
  bodyTextLength: number
  interactiveCount: number
  appRootTextLength: number
}

const READINESS_PROBE = `
  (() => {
    const bodyText = (document.body?.innerText || '').trim();
    const interactive = document.querySelectorAll('a,button,input,textarea,select,summary,[role="button"],[role="link"]').length;
    const appRoot = document.querySelector('#app, #root, [data-v-app], main, nav, header');
    return {
      url: location.href,
      title: document.title,
      readyState: document.readyState,
      hasBody: Boolean(document.body),
      bodyTextLength: bodyText.length,
      interactiveCount: interactive,
      appRootTextLength: (appRoot?.textContent || '').trim().length
    };
  })()
`

function clampWait(timeoutMs: number): number {
  return Math.max(1, Math.min(timeoutMs, MAX_WAIT_MS))
}

function isChromiumErrorPageUrl(url: string): boolean {
  return /^chrome-error:\/\//i.test(url)
}

export function navigationFailureOf(snapshot: TabSnapshot): NavigationFailureData | null {
  if (snapshot.navigationFailure) return snapshot.navigationFailure
  if (!isChromiumErrorPageUrl(snapshot.url)) return null
  return { errorDescription: 'Chromium error page after navigation.', validatedURL: snapshot.url, finalURL: snapshot.url, isMainFrame: true }
}

export async function throwIfNavigationFailed(tab: PageTab, snapshot?: TabSnapshot): Promise<TabSnapshot> {
  const current = snapshot ?? await tab.snapshot()
  const failure = navigationFailureOf(current)
  if (failure) throw navigationFailureError(failure)
  return current
}

function isMainFrameEvent(tab: PageTab, params: Record<string, unknown>): boolean {
  return tab.state.mainFrameId === null || params.frameId === tab.state.mainFrameId
}

interface WaitOptions {
  timeoutMs: number
  timeoutMessage: string
  cancelMessage: string
  done(method: string, params: Record<string, unknown>): boolean
  settled?(snapshot: TabSnapshot): boolean
}

function waitForTab(tab: PageTab, options: WaitOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    let finished = false
    const finish = (error?: unknown) => {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      clearInterval(poll)
      tab.state.listeners.delete(listener)
      if (error) reject(error)
      else resolve()
    }
    const complete = () => {
      tab.snapshot().then(
        (snapshot) => {
          const failure = navigationFailureOf(snapshot)
          finish(failure ? navigationFailureError(failure) : undefined)
        },
        finish
      )
    }
    const listener = (method: string, params: Record<string, unknown>, sessionId?: string) => {
      if (sessionId) return
      if (method === 'Page.navigationBlocked') finish(navigationFailureError(params as unknown as NavigationFailureData))
      else if (options.done(method, params)) complete()
    }
    const timeout = setTimeout(() => finish(new Error(options.timeoutMessage)), options.timeoutMs)
    const poll = setInterval(() => {
      if (!tab.lease.isActive()) {
        finish(new Error(options.cancelMessage))
        return
      }
      tab.snapshot().then((snapshot) => {
        const failure = navigationFailureOf(snapshot)
        if (failure) finish(navigationFailureError(failure))
        else if (options.settled?.(snapshot)) finish()
      }, () => {})
    }, POLL_INTERVAL_MS)
    tab.state.listeners.add(listener)
  })
}

export async function waitForScriptReady(tab: PageTab, timeoutMs = tab.timeouts.blankTabReadyMs): Promise<void> {
  const snapshot = await tab.snapshot()
  if (!snapshot.loading && snapshot.url) return
  const operation = 'wait for script-ready document'
  await tab.operations.run(tab, operation, () => waitForTab(tab, {
    timeoutMs: MAX_WAIT_MS,
    timeoutMessage: `Browser operation '${operation}' timed out for tab ${tab.id}.`,
    cancelMessage: `Browser operation '${operation}' was cancelled for tab ${tab.id}.`,
    done: (method, params) => SCRIPT_READY_EVENTS.has(method) ||
      (method === 'Page.frameStoppedLoading' && isMainFrameEvent(tab, params)),
    settled: (state) => !state.loading
  }).catch((error) => {
    if (error instanceof Error && error.message.startsWith('NavigationFailed:')) return
    throw error
  }), timeoutMs)
}

export async function waitForPageReady(
  tab: PageTab,
  options: { operation: string; requireContent: boolean; timeoutMs: number }
): Promise<void> {
  await throwIfNavigationFailed(tab)
  await waitForScriptReady(tab, Math.min(options.timeoutMs, tab.timeouts.blankTabReadyMs))
  const timeoutMs = clampWait(options.timeoutMs)
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const current = await throwIfNavigationFailed(tab)
    if (!tab.lease.isActive()) throw tab.cancelledError(options.operation)
    const state = normalizeReadinessState(await tab.executeJavaScript<unknown>(READINESS_PROBE, options.operation))
    if (!state) {
      if (Date.now() >= deadline) {
        throw new Error(`Browser operation '${options.operation}' timed out after ${timeoutMs}ms for tab ${tab.id} at ${current.url || 'about:blank'}.`)
      }
      await tab.delay(100, options.operation)
      continue
    }
    const documentReady = state.readyState === 'interactive' || state.readyState === 'complete'
    const blank = state.url === 'about:blank'
    const hasUsefulContent =
      state.bodyTextLength > 0 ||
      state.interactiveCount > 0 ||
      state.appRootTextLength > 0 ||
      state.title.trim().length > 0
    const hasRequiredContent = hasUsefulContent || (
      state.hasBody &&
      (options.operation === 'domSnapshot.ready' || options.operation === 'waitForLoadState.domcontentloaded')
    )
    if (documentReady && (blank || !options.requireContent || hasRequiredContent)) return
    if (Date.now() >= deadline) {
      throw new Error(
        `Browser operation '${options.operation}' timed out after ${timeoutMs}ms for tab ${tab.id} at ${state.url || current.url || 'about:blank'}.`)
    }
    await tab.delay(100, options.operation)
  }
}

function normalizeReadinessState(rawState: unknown): ReadinessState | null {
  let parsed = rawState
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }
  if (!parsed || typeof parsed !== 'object') return null
  const state = parsed as Record<string, unknown>
  return {
    url: typeof state.url === 'string' ? state.url : '',
    title: typeof state.title === 'string' ? state.title : '',
    readyState: typeof state.readyState === 'string' ? state.readyState : '',
    hasBody: state.hasBody === true,
    bodyTextLength: typeof state.bodyTextLength === 'number' ? state.bodyTextLength : 0,
    interactiveCount: typeof state.interactiveCount === 'number' ? state.interactiveCount : 0,
    appRootTextLength: typeof state.appRootTextLength === 'number' ? state.appRootTextLength : 0
  }
}

function normalizeLoadState(state: string): LoadState {
  const normalized = String(state ?? 'load').toLowerCase()
  if (normalized === 'commit' || normalized === 'domcontentloaded' || normalized === 'load' || normalized === 'networkidle') {
    return normalized
  }
  throw new Error(`Unsupported browser load state: ${state}`)
}

export async function waitForLoad(tab: PageTab, state = 'load', timeoutMs = 30_000): Promise<void> {
  const loadState = normalizeLoadState(state)
  const effectiveTimeoutMs = clampWait(timeoutMs)
  if (loadState === 'commit') {
    await waitForCommit(tab, effectiveTimeoutMs)
    return
  }
  if (loadState === 'domcontentloaded') {
    await waitForPageReady(tab, {
      operation: 'waitForLoadState.domcontentloaded',
      requireContent: false,
      timeoutMs: effectiveTimeoutMs
    })
    return
  }
  await waitForLoadEvent(tab, effectiveTimeoutMs)
  await waitForPageReady(tab, {
    operation: `waitForLoadState.${loadState}`,
    requireContent: loadState === 'networkidle',
    timeoutMs: effectiveTimeoutMs
  })
  if (loadState === 'networkidle') await waitForNetworkIdle(tab, effectiveTimeoutMs)
}

async function waitForCommit(tab: PageTab, timeoutMs: number): Promise<void> {
  const snapshot = await throwIfNavigationFailed(tab)
  if (snapshot.url) return
  if (!tab.lease.isActive()) throw tab.cancelledError('waitForLoadState.commit')
  await waitForTab(tab, {
    timeoutMs,
    timeoutMessage: `Browser operation 'waitForLoadState.commit' timed out after ${timeoutMs}ms for tab ${tab.id}.`,
    cancelMessage: `Browser operation 'waitForLoadState.commit' was cancelled for tab ${tab.id}.`,
    done: (method) => COMMIT_EVENTS.has(method),
    settled: (state) => Boolean(state.url)
  })
}

async function waitForLoadEvent(tab: PageTab, timeoutMs: number): Promise<void> {
  const snapshot = await throwIfNavigationFailed(tab)
  if (!snapshot.loading) return
  if (!tab.lease.isActive()) throw tab.cancelledError('waitForLoadState')
  const boundedMs = Math.max(1_000, clampWait(timeoutMs))
  await waitForTab(tab, {
    timeoutMs: boundedMs,
    timeoutMessage: `Browser operation 'waitForLoadState' timed out after ${boundedMs}ms for tab ${tab.id}.`,
    cancelMessage: `Browser operation 'waitForLoadState' was cancelled for tab ${tab.id}.`,
    done: (method, params) => LOAD_EVENTS.has(method) ||
      (method === 'Page.frameStoppedLoading' && isMainFrameEvent(tab, params)),
    settled: (state) => !state.loading
  })
}

async function waitForNetworkIdle(tab: PageTab, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  const timedOut = () => new Error(`Browser operation 'waitForLoadState.networkidle' timed out after ${timeoutMs}ms for tab ${tab.id} at ${tab.state.url || 'about:blank'}.`)
  for (;;) {
    await throwIfNavigationFailed(tab)
    if (Date.now() >= deadline) throw timedOut()
    await waitForLoadEvent(tab, Math.max(1, deadline - Date.now()))
    await waitForQuietNetwork(tab, Math.max(1, deadline - Date.now()), timedOut)
    if (!(await tab.snapshot()).loading) return
  }
}

function waitForQuietNetwork(tab: PageTab, timeoutMs: number, timedOut: () => Error): Promise<void> {
  if (!tab.lease.isActive()) return Promise.reject(tab.cancelledError('waitForLoadState.networkidle'))
  return new Promise((resolve, reject) => {
    let quietTimer: ReturnType<typeof setTimeout>
    const cleanup = () => {
      clearTimeout(quietTimer)
      clearTimeout(hardTimer)
      tab.state.listeners.delete(listener)
    }
    const fail = (error: unknown) => {
      cleanup()
      reject(error)
    }
    const finish = () => {
      cleanup()
      throwIfNavigationFailed(tab).then(() => resolve(), reject)
    }
    const restart = () => {
      clearTimeout(quietTimer)
      quietTimer = setTimeout(finish, NETWORK_IDLE_QUIET_MS)
    }
    const listener = (method: string, params: Record<string, unknown>, sessionId?: string) => {
      if (sessionId) return
      if (method === 'Page.navigationBlocked') fail(navigationFailureError(params as unknown as NavigationFailureData))
      else if (method === 'Page.frameStartedLoading' || method === 'Page.frameStoppedLoading') restart()
    }
    const hardTimer = setTimeout(() => fail(timedOut()), timeoutMs)
    tab.state.listeners.add(listener)
    restart()
  })
}

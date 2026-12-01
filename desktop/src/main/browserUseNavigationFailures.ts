import { BrowserUseBackendError } from './browserUseBackendServer'

export interface BrowserUseNavigationFailure {
  errorCode?: number
  errorDescription: string
  validatedURL: string
  finalURL: string
  isMainFrame: boolean
  timestamp: number
}

const DUPLICATE_WINDOW_MS = 250

export function navigationFailureData(failure: BrowserUseNavigationFailure): Record<string, unknown> {
  return {
    errorCode: failure.errorCode,
    errorDescription: failure.errorDescription,
    validatedURL: failure.validatedURL,
    finalURL: failure.finalURL,
    isMainFrame: failure.isMainFrame
  }
}

export function navigationFailureError(failure: BrowserUseNavigationFailure): BrowserUseBackendError {
  return BrowserUseBackendError.navigationFailed(
    failure.errorDescription || `Navigation failed${failure.errorCode == null ? '' : ` (${failure.errorCode})`}`,
    navigationFailureData(failure)
  )
}

export function isDuplicateNavigationFailure(previous: BrowserUseNavigationFailure | undefined, failure: BrowserUseNavigationFailure): boolean {
  return Boolean(previous &&
    previous.errorCode === failure.errorCode &&
    previous.errorDescription === failure.errorDescription &&
    previous.validatedURL === failure.validatedURL &&
    previous.finalURL === failure.finalURL &&
    Date.now() - previous.timestamp < DUPLICATE_WINDOW_MS)
}

// Aborted loads (-3) and subframe failures are not navigation failures.
export function navigationFailureFromFailLoad(args: unknown[], currentUrl: string): BrowserUseNavigationFailure | null {
  const rawCode = Number(args[1])
  const errorCode = Number.isFinite(rawCode) ? rawCode : undefined
  const errorDescription = typeof args[2] === 'string' && args[2].trim() ? args[2].trim() : 'Navigation failed'
  const validatedURL = typeof args[3] === 'string' && args[3].trim() ? args[3].trim() : currentUrl
  const isMainFrame = args[4] !== false
  if (!isMainFrame || errorCode === -3) return null
  return { errorCode, errorDescription, validatedURL, finalURL: currentUrl, isMainFrame, timestamp: Date.now() }
}

export function chromiumErrorPageFailure(finalURL: string, validatedURL?: string): BrowserUseNavigationFailure | null {
  if (!/^chrome-error:\/\//i.test(finalURL)) return null
  return {
    errorDescription: 'Chromium error page after navigation.',
    validatedURL: validatedURL || finalURL,
    finalURL,
    isMainFrame: true,
    timestamp: Date.now()
  }
}

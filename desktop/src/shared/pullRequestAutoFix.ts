import type { ForgeRefTarget } from './forgeReferences'

export const AUTO_FIX_REACHES = ['fix', 'push', 'reply'] as const

export type AutoFixReach = (typeof AUTO_FIX_REACHES)[number]

export const DEFAULT_AUTO_FIX_REACH: AutoFixReach = 'push'

export type AutoFixNewPullRequests = 'ask' | 'on' | 'off'

export const DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS: AutoFixNewPullRequests = 'ask'

export interface PullRequestAutoFixSettings {
  newPullRequests: AutoFixNewPullRequests
  reach: AutoFixReach
}

export const DEFAULT_PULL_REQUEST_AUTO_FIX_SETTINGS: PullRequestAutoFixSettings = {
  newPullRequests: DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS,
  reach: DEFAULT_AUTO_FIX_REACH
}

export function normalizePullRequestAutoFixSettings(value: unknown): PullRequestAutoFixSettings {
  const source = value != null && typeof value === 'object' ? value as Record<string, unknown> : {}
  const newPullRequests: AutoFixNewPullRequests =
    source.newPullRequests === 'on' || source.newPullRequests === 'off' ? source.newPullRequests : DEFAULT_AUTO_FIX_NEW_PULL_REQUESTS
  const reach: AutoFixReach =
    source.reach === 'fix' || source.reach === 'reply' ? source.reach : DEFAULT_AUTO_FIX_REACH
  return { newPullRequests, reach }
}

export const PULL_WATCHES_CHANGED_CHANNEL = 'pullWatches:changed'

export type AutoFixProgress =
  | { state: 'checking' | 'fixing' | 'passing' }
  | { state: 'waiting'; reason: 'question' | 'unresolved' | 'turnFailed' | 'checkout' }
  | { state: 'paused'; reason: 'signedOut' | 'noPush' }

export type AutoFixViews = Record<string, Array<{ pull: ForgeRefTarget; progress: AutoFixProgress }>>

export type AutoFixView =
  | { kind: 'unavailable'; reason: 'fork' | 'noPush' }
  | { kind: 'elsewhere'; chatTitle: string }
  | { kind: 'off' }
  | { kind: 'on'; progress: AutoFixProgress }

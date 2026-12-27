export const BROWSER_USE_UNAVAILABLE = 'browser_use_unavailable: enable the Browser plugin in Settings to control a browser.'

export interface ReplContext {
  threadId: string
  evaluationId: string
  generation: string
  workspacePath: string
  dotcraft: Record<string, unknown>
  browserSession: Record<string, unknown>
  browserUnavailable?: boolean
}
export interface ReplBrowserActivity {
  backend: 'iab' | 'extension'
  browserFamily?: string
  pageUrl?: string
}
export interface ReplResult {
  resultText?: string
  error?: string
  logs: string[]
  browserActivity?: ReplBrowserActivity
}
export type ReplRequest =
  | { type: 'evaluate'; context: ReplContext; code: string }
  | { type: 'hostResult'; context: ReplContext; id: string; value?: unknown; error?: string }
export type ReplResponse =
  | { type: 'ready' }
  | { type: 'output'; context: ReplContext; text: string }
  | { type: 'result'; context: ReplContext; result: ReplResult }
  | { type: 'host'; context: ReplContext; id: string; method: string; value: unknown }
export interface ReplTransport {
  send(message: ReplResponse): void
  listen(handler: (message: ReplRequest) => void): void
}

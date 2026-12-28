export interface BrowserDownloadRecord {
  id: string
  tabId: string
  threadId?: string
  filename: string
  url: string
  receivedBytes: number
  totalBytes: number
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  path: string
  startedAt: number
}

export interface BrowserVisit {
  id: string
  url: string
  title: string
  visitedAt: number
  agent: boolean
}

export interface BrowserVisitedPage extends BrowserVisit {
  faviconDataUrl?: string
}

export interface BrowserVisitLog {
  visits: BrowserVisit[]
  icons: Record<string, string>
}

export interface BrowserPageSize {
  width: number
  height: number
}

export interface BrowserDeviceState {
  size?: BrowserPageSize
  agentSize?: BrowserPageSize
}

export interface BrowserPageImage {
  dataUrl: string
  name: string
}

export interface BrowserFindState {
  query: string
  current: number
  total: number
  open: boolean
}

export interface BrowserContextLabels {
  back: string
  forward: string
  reload: string
  cut: string
  copy: string
  paste: string
  copyLink: string
  newTab: string
  external: string
  inspect: string
  quoteSelection?: string
  attachImage?: string
}

export type BrowserSelectionKind = 'text' | 'element' | 'region'

export interface BrowserSelectRequest {
  tabId: string
  kind: BrowserSelectionKind
  accent?: string
}

export interface BrowserPageReference {
  id: string
  tabId: string
  threadId?: string
  kind: BrowserSelectionKind
  url: string
  title: string
  text: string
  imageDataUrl?: string
  previewDataUrl?: string
  bounds?: { x: number; y: number; width: number; height: number }
}

export type BrowserFeedbackEvent =
  | { type: 'error'; tabId: string; message: string }
  | { type: 'downloads'; records: BrowserDownloadRecord[] }
  | { type: 'find'; tabId: string; state: BrowserFindState }
  | { type: 'zoom'; tabId: string; percent: number }
  | { type: 'device'; tabId: string; device: BrowserDeviceState }
  | { type: 'image'; tabId: string; image: BrowserPageImage }
  | { type: 'selection'; reference: BrowserPageReference }

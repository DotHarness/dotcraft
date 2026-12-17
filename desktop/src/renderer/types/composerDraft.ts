import type { BrowserFamily } from '../../shared/chromeSetup'

export type ComposerDraftSegment =
  | { type: 'text'; value: string }
  | { type: 'file'; relativePath: string }
  | { type: 'skill'; skillName: string }
  | { type: 'thread'; threadId: string; title: string; projectId?: string }
  | { type: 'project'; projectId: string; name: string }
  | { type: 'browser'; family: BrowserFamily }
  | { type: 'plugin'; pluginKey: string; name: string }

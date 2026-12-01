import type { BrowserFamily } from '../../shared/chromeSetup'

export type ComposerDraftSegment =
  | { type: 'text'; value: string }
  | { type: 'file'; relativePath: string }
  | { type: 'skill'; skillName: string }
  | { type: 'thread'; threadId: string; title: string }
  | { type: 'browser'; family: BrowserFamily }

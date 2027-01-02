import type { AppMentionSegment } from '../utils/appMentions'
import type { BrowserMentionSegment } from '../utils/browserMentions'

export type ComposerDraftSegment =
  | { type: 'text'; value: string }
  | { type: 'file'; relativePath: string }
  | { type: 'skill'; skillName: string }
  | { type: 'thread'; threadId: string; title: string; projectId?: string }
  | { type: 'project'; projectId: string; name: string }
  | BrowserMentionSegment
  | AppMentionSegment
  | { type: 'plugin'; pluginKey: string; name: string }

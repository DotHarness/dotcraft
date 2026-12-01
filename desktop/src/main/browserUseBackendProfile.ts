export interface BrowserUseCapabilityInfo {
  id: string
  description: string
  docs: string
}

const PAGE_ASSETS_CAPABILITY: BrowserUseCapabilityInfo = {
  id: 'pageAssets',
  description: 'Inventory and bundle file assets observed in the current rendered page state.',
  docs: 'docs/capabilities/tab/pageAssets.md'
}

const UNSUPPORTED_DOCS = ['browser.user.history', 'ordinaryDownloads', 'fileUpload', 'fileChooser', 'tab_content_export']

const NOTES = [
  'pageAssets.bundle is supported through Desktop file-transfer approval and temp output.',
  'Text and JSON browser results are capped at 1MB; screenshots are exempt.'
]

export const IAB_BACKEND_PROFILE = {
  id: 'iab' as const,
  name: 'DotCraft In-App Browser',
  browserCapabilities: [
    { id: 'viewport', description: 'Set or reset the embedded browser viewport size.', docs: 'docs/capabilities/browser/viewport.md' },
    {
      id: 'visibility',
      description: 'Show or hide the embedded browser surface.',
      docs: 'docs/capabilities/browser/visibility.md'
    }
  ],
  tabCapabilities: [PAGE_ASSETS_CAPABILITY],
  unsupportedDocs: UNSUPPORTED_DOCS,
  notes: NOTES
}

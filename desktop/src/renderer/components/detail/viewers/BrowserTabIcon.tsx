import { Globe, MousePointer2 } from 'lucide-react'
import type { BrowserViewerTab } from '../../../../shared/viewer/types'

export function BrowserTabIcon({ tab }: { tab: Pick<BrowserViewerTab, 'automationActive' | 'faviconDataUrl'> }): JSX.Element {
  const { faviconDataUrl } = tab
  if (tab.automationActive === true) {
    return <MousePointer2 size={14} strokeWidth={2} aria-hidden style={{ display: 'block', color: 'var(--accent)' }} />
  }
  if (faviconDataUrl) {
    return (
      <img
        src={faviconDataUrl}
        alt=""
        width={14}
        height={14}
        style={{ display: 'block', borderRadius: '2px', flexShrink: 0 }}
      />
    )
  }
  return <Globe size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
}

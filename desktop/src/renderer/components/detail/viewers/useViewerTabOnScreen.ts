import { useDetailPanelPresentation } from '../../../stores/detailPanelPresentation'
import { useTransientOverlayStore } from '../../../stores/transientOverlayStore'
import { useUIStore } from '../../../stores/uiStore'

export function useViewerTabOnScreen(tabId: string): boolean {
  const activeMainView = useUIStore((s) => s.activeMainView)
  const quickOpen = useUIStore((s) => s.quickOpenVisible)
  const blocked = useTransientOverlayStore((s) => s.nativeViewBlockerCount > 0)
  const { activeDetailTab, detailPanelVisible } = useDetailPanelPresentation()
  return activeMainView === 'conversation' && detailPanelVisible && !quickOpen && !blocked
    && activeDetailTab.kind === 'viewer' && activeDetailTab.id === tabId
}

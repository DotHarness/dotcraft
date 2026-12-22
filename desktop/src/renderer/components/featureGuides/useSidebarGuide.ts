import { useEffect } from 'react'
import type { FeatureGuideId } from '../../../shared/featureGuides'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useTransientOverlayStore } from '../../stores/transientOverlayStore'
import { useUIStore } from '../../stores/uiStore'

/** Requests a guide anchored in the sidebar and returns whether it shows. `ready` starts it, and losing `available` closes it. */
export function useSidebarGuide(id: FeatureGuideId, ready: boolean, available: boolean): boolean {
  const enabled = useFeatureGuideStore((state) => state.settings?.enabled === true)
  const active = useFeatureGuideStore((state) => state.active)
  const idle = useConversationStore((state) => state.turnStatus === 'idle')
  const sidebarAvailable = useUIStore((state) => !state.sidebarCollapsed && !state.settingsOpen)
  const overlayOpen = useTransientOverlayStore((state) => state.topDepth > 0)
  const eligible = enabled && idle && sidebarAvailable && !overlayOpen && available && (active === id || (active === null && ready))

  useEffect(() => {
    if (!eligible) return
    const closeIfActive = (): void => {
      const state = useFeatureGuideStore.getState()
      if (state.active === id) state.close(id, false)
    }
    const sync = (): void => {
      if (document.hidden) closeIfActive()
      else useFeatureGuideStore.getState().request(id)
    }
    let mounted = true
    queueMicrotask(() => { if (mounted) sync() })
    document.addEventListener('visibilitychange', sync)
    return () => {
      mounted = false
      document.removeEventListener('visibilitychange', sync)
      closeIfActive()
    }
  }, [eligible, id])

  return eligible && active === id
}

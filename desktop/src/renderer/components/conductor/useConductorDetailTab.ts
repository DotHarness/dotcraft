import { useLayoutEffect } from 'react'
import { useDetailPanelStore } from '../../stores/detailPanelStore'

/** Each time the conductor becomes the open conversation, its Detail Panel shows the Conductor tab. */
export function useConductorDetailTab(activeSpace: string | null): void {
  const detailPanelThreadId = useDetailPanelStore((state) => state.currentThreadId)
  const conductorThreadId = activeSpace !== null && detailPanelThreadId === activeSpace ? activeSpace : null
  useLayoutEffect(() => {
    if (conductorThreadId) useDetailPanelStore.getState().setActiveDetailTab('conductor')
  }, [conductorThreadId])
}

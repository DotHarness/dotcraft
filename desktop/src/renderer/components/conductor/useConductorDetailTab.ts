import { useLayoutEffect } from 'react'
import { useConversationStore } from '../../stores/conversationStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'

/** Keeps the Conductor tab open without replacing the tab the person picked, and opens the panel once the conductor has a conversation. */
export function useConductorDetailTab(activeSpace: string | null): void {
  const detailPanelThreadId = useDetailPanelStore((state) => state.currentThreadId)
  const conductorThreadId = activeSpace !== null && detailPanelThreadId === activeSpace ? activeSpace : null
  const loadedThreadId = useConversationStore.useThreadId()
  const started = useConversationStore((state) => state.turns.length > 0 || state.turnStatus === 'running')
  const reveal = conductorThreadId !== null && loadedThreadId === conductorThreadId && started

  useLayoutEffect(() => {
    if (!conductorThreadId) return
    const store = useDetailPanelStore.getState()
    const panel = store.getPanel()
    if (!panel.openSystemTabs.includes('conductor') || panel.activeDetailTab.kind === 'none') {
      store.setActiveDetailTab('conductor', { reveal: false })
    }
  }, [conductorThreadId])

  useLayoutEffect(() => {
    if (reveal) useDetailPanelStore.getState().maybeAutoShowForReason('conductor')
  }, [reveal, conductorThreadId])
}

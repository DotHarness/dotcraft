import { useLayoutEffect, useRef } from 'react'
import { useConversationStore } from '../../stores/conversationStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'

/** Each time the conductor becomes the open conversation, its Detail Panel shows the Conductor tab. */
export function useConductorDetailTab(activeSpace: string | null): void {
  const detailPanelThreadId = useDetailPanelStore((state) => state.currentThreadId)
  const conductorThreadId = activeSpace !== null && detailPanelThreadId === activeSpace ? activeSpace : null
  const loadedThreadId = useConversationStore.useThreadId()
  const started = useConversationStore((state) => state.turns.length > 0 || state.turnStatus === 'running')
  const reveal = conductorThreadId !== null && loadedThreadId === conductorThreadId && started
  const revealed = useRef<string | null>(null)

  useLayoutEffect(() => {
    if (conductorThreadId) useDetailPanelStore.getState().setActiveDetailTab('conductor', { reveal: false })
    else revealed.current = null
  }, [conductorThreadId])

  useLayoutEffect(() => {
    if (!reveal || revealed.current === conductorThreadId) return
    revealed.current = conductorThreadId
    useDetailPanelStore.getState().setActiveDetailTab('conductor')
  }, [reveal, conductorThreadId])
}

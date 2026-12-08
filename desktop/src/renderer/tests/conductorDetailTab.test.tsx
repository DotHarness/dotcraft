import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useConductorDetailTab } from '../components/conductor/useConductorDetailTab'
import { activateThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'

const CONDUCTOR = 'thread_conductor'

afterEach(() => {
  cleanup()
  activateThreadConversation(null)
})

it('keeps the Detail Panel closed during the introduction and opens it once the conductor has a conversation', () => {
  activateThreadConversation(CONDUCTOR)
  useDetailPanelStore.getState().onThreadSwitched(CONDUCTOR)
  renderHook(() => useConductorDetailTab(CONDUCTOR))

  const panel = () => useDetailPanelStore.getState().getPanel()
  expect(panel().activeDetailTab).toEqual({ kind: 'system', id: 'conductor' })
  expect(panel().detailPanelPreferredVisible).toBe(false)

  act(() => { useConversationStore.setState({ turnStatus: 'running' }) })
  expect(panel().detailPanelPreferredVisible).toBe(true)
})

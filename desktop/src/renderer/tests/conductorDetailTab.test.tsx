import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useConductorDetailTab } from '../components/conductor/useConductorDetailTab'
import { activateThreadConversation, useConversationStore } from '../stores/conversationStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'

const CONDUCTOR = 'thread_conductor'

afterEach(() => {
  cleanup()
  activateThreadConversation(null)
  useDetailPanelStore.getState().reset()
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

it('keeps the tab and visibility the person left when they come back to the conductor', () => {
  activateThreadConversation(CONDUCTOR)
  useDetailPanelStore.getState().onThreadSwitched(CONDUCTOR)
  useConversationStore.setState({ turnStatus: 'running' })
  const { rerender } = renderHook(({ space }: { space: string | null }) => useConductorDetailTab(space), { initialProps: { space: CONDUCTOR as string | null } })

  const panel = () => useDetailPanelStore.getState().getPanel(CONDUCTOR)
  expect(panel().detailPanelPreferredVisible).toBe(true)
  act(() => { useDetailPanelStore.getState().setActiveDetailTab('changes') })

  act(() => {
    activateThreadConversation('thread_other')
    useDetailPanelStore.getState().onThreadSwitched('thread_other')
  })
  rerender({ space: null })
  act(() => {
    activateThreadConversation(CONDUCTOR)
    useDetailPanelStore.getState().onThreadSwitched(CONDUCTOR)
    useConversationStore.setState({ turnStatus: 'running' })
  })
  rerender({ space: CONDUCTOR })
  expect(panel().activeDetailTab).toEqual({ kind: 'system', id: 'changes' })
  expect(panel().openSystemTabs).toContain('conductor')

  act(() => { useDetailPanelStore.getState().setDetailPanelVisible(false) })
  act(() => {
    activateThreadConversation('thread_other')
    useDetailPanelStore.getState().onThreadSwitched('thread_other')
  })
  rerender({ space: null })
  act(() => {
    activateThreadConversation(CONDUCTOR)
    useDetailPanelStore.getState().onThreadSwitched(CONDUCTOR)
    useConversationStore.setState({ turnStatus: 'running' })
  })
  rerender({ space: CONDUCTOR })
  expect(panel().detailPanelPreferredVisible).toBe(false)
})

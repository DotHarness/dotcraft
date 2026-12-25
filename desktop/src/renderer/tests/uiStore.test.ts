import { useDetailPanelStore } from '../stores/detailPanelStore'
import { getRendererTestState, setRendererTestState } from './panelTestState'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateWorkspaceResources } from '../stores/providerConnectionScope'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import {
  DETAIL_DEFAULT_WIDTH,
  DETAIL_DEFAULT_WIDTH_RATIO,
  setSettingsCloseGuard,
  useUIStore
} from '../stores/uiStore'

const ui = () => getRendererTestState()

const settingsSet = vi.fn()

describe('uiStore sidebar section preferences', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    settingsSet.mockResolvedValue(undefined)
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { api: { settings: { set: settingsSet } } }
    })
    setRendererTestState({
      projectsSectionCollapsed: false,
      pinnedSectionCollapsed: false,
      chatsSectionCollapsed: false
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })

  it.each([
    ['projectsSectionCollapsed', 'setProjectsSectionCollapsed'],
    ['pinnedSectionCollapsed', 'setPinnedSectionCollapsed'],
    ['chatsSectionCollapsed', 'setChatsSectionCollapsed']
  ] as const)('updates and persists %s', (key, setter) => {
    for (const value of [true, false]) {
      ui()[setter](value)
      expect(ui()[key]).toBe(value)
      expect(settingsSet).toHaveBeenLastCalledWith({ [key]: value })
    }
  })
})

describe('uiStore welcome state', () => {
  beforeEach(() => {
    activateWorkspaceResources(null)
    useWorkspaceProjectsStore.getState().reset()
    useThreadStore.getState().reset()
    setRendererTestState({
      activeMainView: 'agents',
      settingsOpen: true,
      welcomeDraft: null,
      welcomeDraftsByWorkspace: {},
      welcomeDraftWorkspacePath: null
    })
    ui().setPendingWelcomeTurn(null)
  })

  it('goToNewChat clears active thread and routes to conversation view', () => {
    useThreadStore.getState().setActiveThreadId('thread-123')

    ui().goToNewChat()

    expect(useThreadStore.getState().activeThreadId).toBeNull()
    expect(ui().activeMainView).toBe('conversation')
    expect(ui().settingsOpen).toBe(false)
  })

  it('keeps welcome drafts scoped by workspace', () => {
    ui().setWelcomeDraft({
      text: 'Draft A',
      images: [],
      files: [],
      mode: 'agent',
      providerId: 'provider-a',
      model: 'Default',
    }, '/workspace/a')
    ui().setWelcomeDraft({
      text: 'Draft B',
      images: [],
      files: [],
      mode: 'plan',
      model: 'gpt-test'
    }, '/workspace/b')

    ui().setWelcomeDraftWorkspace('/workspace/a')
    expect(ui().welcomeDraft?.text).toBe('Draft A')
    expect(ui().welcomeDraft?.providerId).toBe('provider-a')

    ui().setWelcomeDraftWorkspace('/workspace/b')
    expect(ui().welcomeDraft?.text).toBe('Draft B')

    ui().clearWelcomeDraft('/workspace/b')
    expect(ui().getWelcomeDraftForWorkspace('/workspace/a')?.text).toBe('Draft A')
    expect(ui().getWelcomeDraftForWorkspace('/workspace/b')).toBeNull()
  })

  it('does not let saving another workspace draft clobber the active welcomeDraftWorkspacePath', () => {
    ui().setWelcomeDraftWorkspace('/workspace/b')
    ui().setWelcomeDraft({
      text: 'Flushed A on unmount',
      images: [],
      files: [],
      mode: 'agent',
      model: 'Default'
    }, '/workspace/a')

    expect(ui().welcomeDraftWorkspacePath).toBe('/workspace/b')
    expect(ui().welcomeDraft).toBeNull()
    expect(ui().getWelcomeDraftForWorkspace('/workspace/a')?.text).toBe('Flushed A on unmount')
  })

  it('stages welcome drafts into the active workspace instead of a stale welcomeDraftWorkspacePath', () => {
    ui().setWelcomeDraft({
      text: 'Unrelated draft in A',
      images: [],
      files: [],
      mode: 'plan',
      model: 'model-a'
    }, '/workspace/a')
    ui().setWelcomeDraftWorkspace('/workspace/a')

    activateWorkspaceResources({
      projectKey: '/workspace/b',
      connectionKey: '/workspace/b',
      connectionId: 'b-1'
    })
    useThreadStore.getState().setActiveThreadId('thread-in-b')

    ui().stageWelcomeDraft({
      text: 'Update the memory test.md: ',
      segments: [{ type: 'text', value: 'Update the memory test.md: ' }],
      selectionStart: 27,
      selectionEnd: 27,
      images: [],
      files: []
    })

    expect(useThreadStore.getState().activeThreadId).toBeNull()
    expect(ui().welcomeDraftWorkspacePath).toBe('/workspace/b')
    expect(ui().getWelcomeDraftForWorkspace('/workspace/b')?.text).toBe('Update the memory test.md: ')
    expect(ui().getWelcomeDraftForWorkspace('/workspace/b')?.mode).toBe('agent')
    expect(ui().getWelcomeDraftForWorkspace('/workspace/a')?.text).toBe('Unrelated draft in A')
  })

  it('consumes pending welcome turns only for their thread as first-turn transport data', () => {
    const inputParts = [{ type: 'text' as const, text: 'hello' }]
    ui().setPendingWelcomeTurn({ threadId: 'thread-message', text: 'hello', inputParts })
    expect(ui().consumePendingWelcomeTurnIfMatch('other-thread')).toBeNull()
    expect(ui().consumePendingWelcomeTurnIfMatch('thread-message')).toEqual({
      clientUserMessageId: expect.any(String), text: 'hello', inputParts
    })
    expect(ui().consumePendingWelcomeTurnIfMatch('thread-message')).toBeNull()

    ui().setPendingWelcomeTurn({ threadId: 'thread-goal', text: 'review the branch', inputParts, sentAsGoal: true })
    expect(ui().consumePendingWelcomeTurnIfMatch('thread-goal')?.sentAsGoal).toBe(true)
  })
})

describe('uiStore responsive panel preferences', () => {
  beforeEach(() => {
    useThreadStore.setState({ activeThreadId: 'thread-a' })
    setRendererTestState({
      sidebarPreferredCollapsed: false,
      sidebarCollapsed: false,
      detailPanelPreferredVisible: true,
      detailPanelVisible: true,
      detailPanelWidth: DETAIL_DEFAULT_WIDTH,
      detailPanelWidthRatio: DETAIL_DEFAULT_WIDTH_RATIO,
      responsiveLayout: 'full',
      activeDetailTab: { kind: 'system', id: 'changes' },
      lastActiveSystemTab: 'changes',
      selectedChangeKey: null,
      autoShowReasons: new Set<string>()
    })
  })

  it('preserves a manually hidden detail panel across breakpoint changes', () => {
    ui().setDetailPanelVisible(false)

    expect(ui().detailPanelPreferredVisible).toBe(false)
    expect(useDetailPanelStore.getState().getPanel('thread-a').detailPanelPreferredVisible).toBe(false)
    expect(ui().detailPanelVisible).toBe(false)

    ui().setResponsiveLayout('collapsed')
    ui().setResponsiveLayout('full')

    expect(ui().detailPanelPreferredVisible).toBe(false)
    expect(ui().detailPanelVisible).toBe(false)
  })

  it('restores the preferred sidebar expansion after leaving the collapsed breakpoint', () => {
    ui().setSidebarCollapsed(false)
    ui().setResponsiveLayout('collapsed')

    expect(ui().sidebarCollapsed).toBe(true)

    ui().setResponsiveLayout('full')

    expect(ui().sidebarPreferredCollapsed).toBe(false)
    expect(ui().sidebarCollapsed).toBe(false)
  })

  it('auto-opening the detail panel updates the stored preference', () => {
    ui().setDetailPanelVisible(false)
    ui().setResponsiveLayout('no-detail')

    ui().showChangesForKey('src/foo.ts')

    expect(ui().detailPanelPreferredVisible).toBe(true)
    expect(ui().detailPanelVisible).toBe(false)

    ui().setResponsiveLayout('full')

    expect(ui().detailPanelVisible).toBe(true)
    expect(ui().selectedChangeKey).toBe('src/foo.ts')
  })

  it('records one-shot auto-show reasons until reset', () => {
    ui().setDetailPanelVisible(false)
    expect(ui().maybeAutoShowForReason('link:thread-1:item-2')).toBe(true)
    expect(ui().maybeAutoShowForReason('link:thread-1:item-2')).toBe(false)
    expect(ui().detailPanelPreferredVisible).toBe(true)

    ui().resetAutoShowReasons()
    expect(ui().autoShowReasons.size).toBe(0)
    expect(ui().maybeAutoShowForReason('link:thread-1:item-2')).toBe(true)
  })

  it('switches detail tabs without revealing the panel only when asked', () => {
    ui().setDetailPanelVisible(false)

    ui().setActiveDetailTab('plan', { reveal: false })
    expect(ui().activeDetailTab).toEqual({ kind: 'system', id: 'plan' })
    expect(ui().lastActiveSystemTab).toBe('plan')

    ui().setActiveViewerTab('vtab-hidden', { reveal: false })
    expect(ui().activeDetailTab).toEqual({ kind: 'viewer', id: 'vtab-hidden' })
    expect(ui().detailPanelPreferredVisible).toBe(false)
    expect(useDetailPanelStore.getState().getPanel('thread-a').detailPanelPreferredVisible).toBe(false)
    expect(ui().detailPanelVisible).toBe(false)

    ui().setActiveDetailTab('plan')
    expect(ui().detailPanelPreferredVisible).toBe(true)
    expect(useDetailPanelStore.getState().getPanel('thread-a').detailPanelPreferredVisible).toBe(true)
    expect(ui().detailPanelVisible).toBe(true)
  })
})

describe('uiStore settings dialog', () => {
  beforeEach(() => {
    setRendererTestState({ activeMainView: 'skills', settingsOpen: false, activeSettingsTab: 'general' })
  })

  it('opens over the current main view on the requested page', () => {
    ui().openSettings('appearance')

    expect(ui()).toMatchObject({ settingsOpen: true, activeSettingsTab: 'appearance', activeMainView: 'skills' })
  })

  it('closes when the main view navigates', () => {
    ui().openSettings()
    ui().setActiveMainView('automations')

    expect(ui()).toMatchObject({ settingsOpen: false, activeMainView: 'automations' })
  })

  it('stays open while the registered guard vetoes closing', () => {
    let allow = false
    const unregister = setSettingsCloseGuard(() => allow)
    ui().openSettings()

    ui().requestCloseSettings()
    expect(ui().settingsOpen).toBe(true)

    allow = true
    ui().requestCloseSettings()
    expect(ui().settingsOpen).toBe(false)
    unregister()
  })
})

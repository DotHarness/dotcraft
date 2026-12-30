import './setupPluginRuntime'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ModelPicker } from '../components/conversation/ModelPicker'
import { InputComposer } from '../components/conversation/InputComposer'
import { MessageStream } from '../components/conversation/MessageStream'
import { ReasoningLevelsRows } from '../components/settings/panels/ReasoningLevelsRows'
import { useComposerPreferencesStore } from '../stores/composerPreferencesStore'
import { useConversationStore } from '../stores/conversationStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useModelCatalogStore, type ModelCatalogItem, type ModelCatalogState } from '../stores/modelCatalogStore'
import { useProvidersStore } from '../stores/providersStore'
import { DEFAULT_VISIBLE_REASONING_EFFORTS } from '../../shared/reasoningVisibility'
import { echoOptimisticTurn } from '../utils/startTurn'
import { mergeRestoredTurns } from '../stores/turnItemsHydration'
import { installDesktopApiMock } from './desktopApiMock'

const ASTRA_MODEL: ModelCatalogItem = {
  id: 'gpt-6.3-astra',
  displayName: 'GPT-6.3 Astra',
  ownedBy: 'openai',
  reasoning: {
    supportsDisable: false,
    supportedEfforts: [
      { effort: 'low', label: 'Low' },
      { effort: 'medium', label: 'Medium' },
      { effort: 'high', label: 'High' },
      { effort: 'extraHigh', label: 'Extra High' },
      { effort: 'max', label: 'Max' },
      { effort: 'ultra', label: 'Ultra' },
      { effort: 'persistent', label: 'Persistent' }
    ],
    defaultEffort: 'medium',
    supportedOutputs: ['full'],
    defaultOutput: 'full'
  }
}

const ORDINARY_MODEL: ModelCatalogItem = {
  id: 'gpt-6.2',
  displayName: 'GPT-6.2',
  ownedBy: 'openai',
  reasoning: {
    supportsDisable: false,
    supportedEfforts: [
      { effort: 'low', label: 'Low' },
      { effort: 'medium', label: 'Medium' },
      { effort: 'high', label: 'High' }
    ],
    defaultEffort: 'medium',
    supportedOutputs: ['full'],
    defaultOutput: 'full'
  }
}

beforeEach(() => {
  installDesktopApiMock({
    initialLocale: 'en',
    settings: { get: async () => ({ locale: 'en' }), set: async () => undefined },
    appServer: { sendRequest: vi.fn().mockResolvedValue({}), sendRequestRaw: vi.fn().mockResolvedValue({}), onNotification: () => () => {} },
    voice: undefined
  })
  useComposerPreferencesStore.setState({
    visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS]
  })
  useConversationStore.setState({
    turns: [],
    turnStatus: 'idle',
    activeTurnId: null,
    queuedInputs: [],
    pendingMessage: null
  })
  useConnectionStore.setState({ status: 'connected' })
})

describe('Persistent reasoning UI', () => {
  it('offers Persistent only when enabled in visibility settings and selects it on click', () => {
    const onReasoningChange = vi.fn()
    const { rerender } = render(
      <LocaleProvider loadSettings={false}>
        <ModelPicker
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra']}
          modelCatalog={[ASTRA_MODEL]}
          reasoningValue="medium"
          allowDefaultModel={false}
          triggerStyle={{}}
          onReasoningChange={onReasoningChange}
        />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Select model' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Persistent' })).toBeNull()

    useComposerPreferencesStore.setState({
      visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS, 'persistent']
    })
    rerender(
      <LocaleProvider loadSettings={false}>
        <ModelPicker
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra']}
          modelCatalog={[ASTRA_MODEL]}
          reasoningValue="medium"
          allowDefaultModel={false}
          triggerStyle={{}}
          onReasoningChange={onReasoningChange}
        />
      </LocaleProvider>
    )

    fireEvent.click(within(dialog).getByRole('button', { name: 'Persistent' }))
    expect(onReasoningChange).toHaveBeenCalledWith('persistent')
  })

  it('opens the model menu when clicking the effort label inside the combined header button', () => {
    useComposerPreferencesStore.setState({
      visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS, 'persistent']
    })
    render(
      <LocaleProvider loadSettings={false}>
        <ModelPicker
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra']}
          modelCatalog={[ASTRA_MODEL]}
          reasoningValue="persistent"
          allowDefaultModel={false}
          triggerStyle={{}}
        />
      </LocaleProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Select model' }))
    const dialog = screen.getByRole('dialog')
    const effortLabel = dialog.querySelector('.model-picker-effort')
    expect(effortLabel).toBeTruthy()
    fireEvent.click(effortLabel!)
    expect(within(dialog).getByRole('menu')).toBeTruthy()
  })

  it('keeps the Working timer visible while a Persistent turn runs even after switching composer effort', () => {
    const startedAt = new Date(Date.now() - 65_000).toISOString()
    useConversationStore.setState({
      turnStatus: 'running',
      activeTurnId: 'turn-1',
      turns: [{
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'running',
        startedAt,
        reasoningEffort: 'persistent',
        items: []
      }]
    })

    const { rerender } = render(
      <LocaleProvider loadSettings={false}>
        <MessageStream persistentWorking />
      </LocaleProvider>
    )
    expect(screen.getByRole('timer').textContent).toMatch(/Working 1m 0[5-9]s/)

    rerender(
      <LocaleProvider loadSettings={false}>
        <MessageStream persistentWorking={false} />
      </LocaleProvider>
    )
    expect(screen.getByRole('timer').textContent).toMatch(/Working 1m 0[5-9]s/)

    act(() => {
      useConversationStore.setState({
        turnStatus: 'idle',
        activeTurnId: null,
        turns: [{
          id: 'turn-1',
          threadId: 'thread-1',
          status: 'completed',
          startedAt,
          reasoningEffort: 'persistent',
          items: []
        }]
      })
    })
    expect(screen.queryByRole('timer')).toBeNull()
  })

  it('does not show the Working timer when switching to Persistent while a non-Persistent turn runs', () => {
    useConversationStore.setState({
      turnStatus: 'running',
      activeTurnId: 'turn-2',
      turns: [{
        id: 'turn-2',
        threadId: 'thread-1',
        status: 'running',
        startedAt: new Date(Date.now() - 15_000).toISOString(),
        reasoningEffort: 'medium',
        items: []
      }]
    })

    render(
      <LocaleProvider loadSettings={false}>
        <MessageStream persistentWorking />
      </LocaleProvider>
    )
    expect(screen.queryByRole('timer')).toBeNull()
  })

  it('preserves a turn reasoning effort across optimistic echo, promotion, turn/started, and thread restoration', () => {
    const echo = echoOptimisticTurn({
      clientUserMessageId: 'msg-1',
      threadId: 'thread-1',
      workspacePath: 'X:\\repo',
      text: 'Run long task',
      renameThreadFromText: false,
      modelSettings: {
        model: 'gpt-6.3-astra',
        reasoning: { enabled: true, effort: 'persistent', output: 'full' }
      }
    })
    expect(echo).not.toBeNull()
    expect(useConversationStore.getState().turns[0]?.reasoningEffort).toBe('persistent')

    useConversationStore.getState().promoteOptimisticTurn(echo!.optimisticTurnId, 'server-turn-1')
    expect(useConversationStore.getState().turns[0]?.reasoningEffort).toBe('persistent')

    useConversationStore.getState().onTurnStarted({
      id: 'server-turn-1',
      threadId: 'thread-1',
      status: 'running',
      startedAt: new Date().toISOString(),
      items: []
    }, 'high')
    expect(useConversationStore.getState().turns[0]?.reasoningEffort).toBe('persistent')

    const restored = mergeRestoredTurns(useConversationStore.getState().turns, [{
      id: 'server-turn-1',
      threadId: 'thread-1',
      status: 'running',
      startedAt: new Date().toISOString(),
      items: []
    }])
    expect(restored[0]?.reasoningEffort).toBe('persistent')
  })

  it('switches to Persistent directly on /persistent for a supporting model, and opens the model submenu otherwise', () => {
    useComposerPreferencesStore.setState({
      visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS, 'persistent']
    })
    const onReasoningChange = vi.fn()
    const onSelectModelWithReasoning = vi.fn()

    const { rerender } = render(
      <LocaleProvider loadSettings={false}>
        <InputComposer
          threadId="thread-1"
          workspacePath="X:\repo"
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra', 'gpt-6.2']}
          modelCatalog={[ASTRA_MODEL, ORDINARY_MODEL]}
          reasoningValue="medium"
          onReasoningChange={onReasoningChange}
          onSelectModelWithReasoning={onSelectModelWithReasoning}
        />
      </LocaleProvider>
    )

    const editor = screen.getByRole('textbox')
    editor.textContent = '/persistent'
    fireEvent.input(editor)
    fireEvent.keyDown(editor, { key: 'Enter', code: 'Enter' })
    expect(onReasoningChange).toHaveBeenCalledWith('persistent')
    expect(screen.queryByRole('listbox', { name: 'Choose a model for Persistent mode' })).toBeNull()

    rerender(
      <LocaleProvider loadSettings={false}>
        <InputComposer
          threadId="thread-2"
          workspacePath="X:\repo"
          modelName="gpt-6.2"
          modelOptions={['gpt-6.3-astra', 'gpt-6.2']}
          modelCatalog={[ASTRA_MODEL, ORDINARY_MODEL]}
          reasoningValue="medium"
          onReasoningChange={onReasoningChange}
          onSelectModelWithReasoning={onSelectModelWithReasoning}
        />
      </LocaleProvider>
    )

    const editor2 = screen.getByRole('textbox')
    editor2.textContent = '/persistent'
    fireEvent.input(editor2)
    fireEvent.keyDown(editor2, { key: 'Enter', code: 'Enter' })

    const picker = screen.getByRole('listbox', { name: 'Choose a model for Persistent mode' })
    const option = within(picker).getByRole('option', { name: /GPT-6.3 Astra/ })
    expect(within(picker).queryByRole('option', { name: /GPT-6.2/ })).toBeNull()
    fireEvent.mouseDown(option, { button: 2 })
    expect(onSelectModelWithReasoning).not.toHaveBeenCalled()
    fireEvent.click(option)
    expect(onSelectModelWithReasoning).toHaveBeenCalledWith('gpt-6.3-astra', 'persistent')
  })

  it('uses Persistent for /goal while a listed model supports it, and sends a typed objective as a message', async () => {
    const sendRequest = vi.fn(async (method: string) => method === 'thread/goal/get' ? { goal: null } : {})
    installDesktopApiMock({ appServer: { sendRequest, onNotification: () => () => {} }, voice: undefined })
    useConnectionStore.setState({ status: 'connected', capabilities: { threadGoals: true } })
    useComposerPreferencesStore.setState({
      visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS, 'persistent']
    })
    const onReasoningChange = vi.fn()
    render(
      <LocaleProvider loadSettings={false}>
        <InputComposer
          threadId="thread-1"
          workspacePath="X:\repo"
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra']}
          modelCatalog={[ASTRA_MODEL]}
          reasoningValue="medium"
          onReasoningChange={onReasoningChange}
        />
      </LocaleProvider>
    )
    const submit = (text: string): void => {
      const editor = screen.getByRole('textbox')
      editor.textContent = text
      fireEvent.input(editor)
      fireEvent.keyDown(editor, { key: 'Enter', code: 'Enter' })
    }

    submit('/goal')
    expect(onReasoningChange).toHaveBeenCalledWith('persistent')

    submit('/goal Fix tests')
    await waitFor(() => expect(sendRequest.mock.calls.some(([method]) => method === 'turn/start')).toBe(true))
    expect(sendRequest.mock.calls.some(([method]) => method === 'thread/goal/set')).toBe(false)
  })

  it('shows the Persistent mode setting when a non-default provider advertises Persistent', () => {
    const emptyCatalog = (providerId: string | null, models: ModelCatalogItem[]): ModelCatalogState => ({
      source: undefined,
      refreshedAt: undefined,
      refreshNotice: undefined,
      status: 'ready',
      models,
      modelOptions: models.map((model) => model.id),
      providerId,
      modelListUnsupportedEndpoint: false,
      errorCode: null,
      errorMessage: null
    })

    useProvidersStore.setState({ providers: [], status: 'ready' })
    useModelCatalogStore.setState({
      catalogs: new Map([[null, emptyCatalog('anthropic', [ORDINARY_MODEL])]])
    })

    const { rerender } = render(
      <LocaleProvider loadSettings={false}>
        <ReasoningLevelsRows />
      </LocaleProvider>
    )
    expect(screen.queryByRole('switch', { name: 'Persistent mode' })).toBeNull()

    act(() => {
      useModelCatalogStore.setState({
        catalogs: new Map([
          [null, emptyCatalog('anthropic', [ORDINARY_MODEL])],
          ['chatgpt', emptyCatalog('chatgpt', [ASTRA_MODEL])]
        ])
      })
    })

    rerender(
      <LocaleProvider loadSettings={false}>
        <ReasoningLevelsRows />
      </LocaleProvider>
    )
    expect(screen.getByRole('switch', { name: 'Persistent mode' })).toBeTruthy()

    act(() => {
      useConnectionStore.setState({
        status: 'connected',
        capabilities: {
          ...useConnectionStore.getState().capabilities,
          providerManagement: true
        }
      })
      useProvidersStore.setState({
        providers: [{ id: 'anthropic', displayName: 'Anthropic', protocol: 'anthropic-messages', authMethod: 'apiKey' }],
        status: 'ready'
      })
    })

    rerender(
      <LocaleProvider loadSettings={false}>
        <ReasoningLevelsRows />
      </LocaleProvider>
    )
    expect(screen.queryByRole('switch', { name: 'Persistent mode' })).toBeNull()
  })

  it('toggles Available reasoning levels and resets to Use default', () => {
    useComposerPreferencesStore.setState({
      visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS]
    })
    useProvidersStore.setState({ providers: [], status: 'ready' })
    useModelCatalogStore.setState({ catalogs: new Map() })

    render(
      <LocaleProvider loadSettings={false}>
        <ReasoningLevelsRows />
      </LocaleProvider>
    )

    const trigger = screen.getByRole('button', { name: 'Available reasoning levels' })
    expect(trigger.textContent).toContain('Use default')

    fireEvent.click(trigger)
    const ultraItem = screen.getByRole('menuitemcheckbox', { name: 'Ultra' })
    expect(ultraItem.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(ultraItem)
    expect(trigger.textContent).toContain('5 selected')

    fireEvent.click(screen.getByRole('menuitem', { name: 'Use default' }))
    expect(trigger.textContent).toContain('Use default')
  })

  it('distinguishes Ultra and Persistent visual states across trigger pill, header, and slider', () => {
    useComposerPreferencesStore.setState({
      visibleReasoningEfforts: [...DEFAULT_VISIBLE_REASONING_EFFORTS, 'max', 'ultra', 'persistent']
    })
    const { rerender } = render(
      <LocaleProvider loadSettings={false}>
        <ModelPicker
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra']}
          modelCatalog={[ASTRA_MODEL]}
          reasoningValue="ultra"
          allowDefaultModel={false}
          triggerStyle={{}}
        />
      </LocaleProvider>
    )

    const trigger = screen.getByRole('button', { name: 'Select model' })
    const triggerUltraLabel = trigger.querySelector('[data-reasoning-effort="ultra"]')
    expect(triggerUltraLabel?.getAttribute('data-highlighted')).toBe('true')
    expect(triggerUltraLabel?.getAttribute('data-persistent')).toBeNull()

    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('.model-picker-slider')?.getAttribute('data-highlighted')).toBe('true')
    expect(dialog.querySelector('.model-picker-slider')?.getAttribute('data-orbit')).toBeNull()
    expect(dialog.querySelector('.model-picker-effort')?.getAttribute('data-highlighted')).toBe('true')
    expect(dialog.querySelector('.model-picker-trigger-effort')).toBeNull()
    expect(trigger.querySelector('.model-picker-trigger-effort')).toBeTruthy()

    rerender(
      <LocaleProvider loadSettings={false}>
        <ModelPicker
          modelName="gpt-6.3-astra"
          modelOptions={['gpt-6.3-astra']}
          modelCatalog={[ASTRA_MODEL]}
          reasoningValue="persistent"
          allowDefaultModel={false}
          triggerStyle={{}}
        />
      </LocaleProvider>
    )

    const triggerPersistentLabel = trigger.querySelector('[data-reasoning-effort="persistent"]')
    expect(triggerPersistentLabel?.getAttribute('data-persistent')).toBe('true')
    expect(triggerPersistentLabel?.getAttribute('data-highlighted')).toBeNull()
    expect(dialog.querySelector('.model-picker-slider')?.getAttribute('data-orbit')).toBe('true')
    expect(dialog.querySelector('.model-picker-slider')?.getAttribute('data-highlighted')).toBeNull()
    expect(dialog.querySelector('.model-picker-effort')?.getAttribute('data-persistent')).toBe('true')
  })
})

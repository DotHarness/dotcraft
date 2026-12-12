import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useModelCatalog } from '../../hooks/useModelCatalog'
import { useCoalescedCommit } from '../../hooks/useCoalescedCommit'
import { useConnectionStore } from '../../stores/connectionStore'
import { readConfigValue, useConfigStore, type ConfigObject } from '../../stores/configStore'
import { useModelCatalogStore, type InferenceSpeedWire } from '../../stores/modelCatalogStore'
import type { WelcomeDraft } from '../../stores/uiStore'
import { addToast } from '../../stores/toastStore'
import { createManualModelPreference, findProviderPreference, readProviderPreferences, type ModelPreference } from '../../../shared/modelPreference'
import { providerPreferenceEdit, resolveWorkspaceProviderFromConfig } from '../../utils/workspaceCoreConfig'
import { buildReasoningPayload, DEFAULT_REASONING_CONFIG, readReasoningObject } from './modelReasoning'
import { createCatalogDefaultPreference, normalizePreferenceForModel } from './PreferenceModelPicker'
import type { ReasoningQuickValue } from './ModelPicker'
import { readInferenceSpeed } from './modelSpeed'

type Selection = { providerId: string; preference: ModelPreference }
type PendingReasoning = { next: Selection; baseline: Selection; revision: number }

function configurationKey(config: ConfigObject | null): string | null {
  return config == null ? null : JSON.stringify([
    resolveWorkspaceProviderFromConfig(config), readConfigValue(config, 'ProviderPreferences') ?? null
  ])
}

function draftSelection(draft: WelcomeDraft | null): Selection {
  return {
    providerId: draft?.providerId?.trim() ?? '',
    preference: {
      model: draft?.model || 'Default',
      reasoning: readReasoningObject(draft?.reasoning) ?? DEFAULT_REASONING_CONFIG,
      speed: readInferenceSpeed(draft?.speed)
    }
  }
}

export function useWelcomeModelControls({ workspaceConfig, initialDraftRef, workspaceReady = true }: {
  workspaceConfig: ConfigObject | null
  initialDraftRef: RefObject<WelcomeDraft | null>
  workspaceReady?: boolean
}) {
  const t = useT()
  const status = useConnectionStore((state) => state.status)
  const capabilities = useConnectionStore((state) => state.capabilities)
  const revision = useModelCatalogStore((state) => state.revision)
  const configConfirmed = useConfigStore((state) => state.confirmed)
  const resolvedRevision = useRef<number | null>(null)
  const loadModels = useModelCatalogStore((state) => state.loadIfNeeded)
  const [selection, setSelection] = useState(() => draftSelection(initialDraftRef.current))
  const [modelApplying, setModelApplying] = useState(false)
  const resolvedWorkspace = useRef<Selection | null>(null)
  const lastConfigurationKey = useRef<string | null>(null)
  const optimisticReasoning = useRef<PendingReasoning | null>(null)
  const configKey = configurationKey(workspaceConfig)
  const modelApiAvailable = workspaceReady && status === 'connected' && capabilities?.modelCatalogManagement === true &&
    capabilities?.workspaceConfigManagement === true
  const configuredProvider = resolveWorkspaceProviderFromConfig(workspaceConfig ?? {})
  const configuredPreference = findProviderPreference(
    readProviderPreferences(readConfigValue(workspaceConfig, 'ProviderPreferences')), configuredProvider
  )
  const pendingConfiguration = revision !== resolvedRevision.current || configKey !== lastConfigurationKey.current
  const current = optimisticReasoning.current?.next ?? (pendingConfiguration && configuredProvider
    ? { providerId: configuredProvider, preference: configuredPreference ?? createManualModelPreference('') }
    : selection)
  const { providerId, preference } = current
  const catalog = useModelCatalog(providerId, modelApiAvailable && workspaceConfig != null && Boolean(providerId))

  const isCurrentScope = useCallback((requestRevision: number): boolean =>
    useConnectionStore.getState().status === 'connected' &&
    useModelCatalogStore.getState().revision === requestRevision, [])

  useEffect(() => {
    if (!modelApiAvailable || workspaceConfig == null) return
    const workspacePreferenceChanged = lastConfigurationKey.current != null && lastConfigurationKey.current !== configKey
    lastConfigurationKey.current = configKey
    resolvedRevision.current = revision
    const nextProviderId = resolveWorkspaceProviderFromConfig(workspaceConfig)
    if (initialDraftRef.current && !workspacePreferenceChanged && !nextProviderId) return
    let disposed = false
    const active = (): boolean => !disposed && isCurrentScope(revision) &&
      configurationKey(useConfigStore.getState().config) === configKey
    const apply = (nextPreference: ModelPreference): void => {
      if (!active()) return
      const next = { providerId: nextProviderId, preference: nextPreference }
      resolvedWorkspace.current = next
      if (!optimisticReasoning.current) setSelection(next)
    }
    const remembered = findProviderPreference(
      readProviderPreferences(readConfigValue(workspaceConfig, 'ProviderPreferences')), nextProviderId
    )
    if (remembered || !nextProviderId) {
      apply(remembered ?? createManualModelPreference(''))
      return
    }
    const unresolved = { providerId: nextProviderId, preference: createManualModelPreference('') }
    resolvedWorkspace.current = unresolved
    setSelection(unresolved)
    if (!configConfirmed) return
    const seed = async (): Promise<void> => {
      const result = await loadModels(false, nextProviderId)
      if (!result || !active()) return
      const nextPreference = createCatalogDefaultPreference(result.models[0], result.modelOptions[0] ?? '')
      if (!nextPreference.model) {
        apply(createManualModelPreference(''))
        return
      }
      try {
        await useConfigStore.getState().write([
          { keyPath: 'ProviderId', value: nextProviderId }, providerPreferenceEdit(nextProviderId, nextPreference)
        ])
        apply(nextPreference)
      } catch {
        apply(createManualModelPreference(''))
      }
    }
    void seed()
    return () => { disposed = true }
  }, [configConfirmed, configKey, initialDraftRef, isCurrentScope, loadModels, modelApiAvailable, revision, workspaceConfig])

  const hydrateDraft = useCallback((draft: WelcomeDraft): void => {
    setSelection(resolvedWorkspace.current ?? draftSelection(draft))
  }, [])

  const persist = useCallback(async (next: ModelPreference, nextProviderId: string): Promise<boolean> => {
    if (!modelApiAvailable || configKey == null || !isCurrentScope(revision) ||
        configurationKey(useConfigStore.getState().config) !== configKey ||
        !nextProviderId.trim() || !next.model.trim() || next.model === 'Default') return false
    await useConfigStore.getState().write([
      { keyPath: 'ProviderId', value: nextProviderId }, providerPreferenceEdit(nextProviderId, next)
    ])
    return isCurrentScope(revision)
  }, [configKey, isCurrentScope, modelApiAvailable, revision])

  const reasoningCommit = useCoalescedCommit<PendingReasoning>((pending) => {
    const settle = (): boolean => {
      if (optimisticReasoning.current !== pending) return false
      optimisticReasoning.current = null
      return isCurrentScope(pending.revision)
    }
    persist(pending.next.preference, pending.next.providerId).then((saved) => {
      if (settle()) setSelection(saved ? pending.next : pending.baseline)
    }, (error: unknown) => {
      if (!settle()) return
      setSelection(pending.baseline)
      addToast(`Failed to save thinking: ${error instanceof Error ? error.message : String(error)}`, 'error')
    })
  })

  const settleReasoning = useCallback((): void => {
    reasoningCommit.cancel()
    optimisticReasoning.current = null
  }, [reasoningCommit])

  const saveSelection = useCallback(async (next: Selection, failure: string): Promise<void> => {
    if (!modelApiAvailable || workspaceConfig == null) return
    settleReasoning()
    const previous = current
    setModelApplying(true)
    setSelection(next)
    try {
      if (!await persist(next.preference, next.providerId) && isCurrentScope(revision)) setSelection(previous)
    } catch (error) {
      if (isCurrentScope(revision)) {
        setSelection(previous)
        addToast(`${failure}: ${error instanceof Error ? error.message : String(error)}`, 'error')
      }
    } finally {
      if (isCurrentScope(revision)) setModelApplying(false)
    }
  }, [current, isCurrentScope, modelApiAvailable, persist, revision, settleReasoning, workspaceConfig])

  useEffect(() => { setModelApplying(false) }, [revision, modelApiAvailable])

  const handleModelChange = useCallback(async (nextModel: string): Promise<void> => {
    if (!nextModel || nextModel === 'Default' || nextModel === preference.model) return
    await saveSelection({ providerId, preference: normalizePreferenceForModel({
      ...preference, model: nextModel
    }, catalog.models) }, 'Failed to save model')
  }, [catalog.models, preference, providerId, saveSelection])

  const handleSelectModelWithReasoning = useCallback(async (nextModel: string, reasoning: ReasoningQuickValue): Promise<void> => {
    if (!nextModel || nextModel === 'Default') return
    const normalized = normalizePreferenceForModel({ ...preference, model: nextModel }, catalog.models)
    const nextReasoning = buildReasoningPayload(reasoning, normalized.reasoning) ?? normalized.reasoning
    await saveSelection({ providerId, preference: { ...normalized, reasoning: nextReasoning } }, 'Failed to save model')
  }, [catalog.models, preference, providerId, saveSelection])

  const handleProviderChange = useCallback(async (nextProviderId: string): Promise<void> => {
    if (!modelApiAvailable || workspaceConfig == null || !nextProviderId || nextProviderId === providerId) return
    settleReasoning()
    setModelApplying(true)
    try {
      const result = await loadModels(false, nextProviderId)
      if (!result || !isCurrentScope(revision) || configurationKey(useConfigStore.getState().config) !== configKey) return
      const remembered = findProviderPreference(
        readProviderPreferences(readConfigValue(workspaceConfig, 'ProviderPreferences')), nextProviderId
      )
      const next = remembered
        ? normalizePreferenceForModel(remembered, result.models)
        : createCatalogDefaultPreference(result.models[0], result.modelOptions[0] ?? '')
      if (!next.model) {
        addToast(t('composer.providerModelUnavailable'), 'error')
        return
      }
      if (await persist(next, nextProviderId)) setSelection({ providerId: nextProviderId, preference: next })
    } catch (error) {
      if (isCurrentScope(revision)) {
        addToast(`Failed to switch provider: ${error instanceof Error ? error.message : String(error)}`, 'error')
      }
    } finally {
      if (isCurrentScope(revision)) setModelApplying(false)
    }
  }, [configKey, isCurrentScope, loadModels, modelApiAvailable, persist, providerId, revision, settleReasoning, t, workspaceConfig])

  const handleReasoningChange = useCallback((value: ReasoningQuickValue): void => {
    if (!modelApiAvailable || workspaceConfig == null) return
    const fallback = createCatalogDefaultPreference(catalog.models.find((model) => model.id === preference.model), preference.model).reasoning
    const next = { providerId, preference: {
      ...preference, reasoning: buildReasoningPayload(value, preference.reasoning) ?? fallback
    } }
    const pending = { next, baseline: optimisticReasoning.current?.baseline ?? current, revision }
    optimisticReasoning.current = pending
    setSelection(next)
    reasoningCommit.schedule(pending)
  }, [catalog.models, current, modelApiAvailable, preference, providerId, reasoningCommit, revision, workspaceConfig])

  const handleSpeedChange = useCallback(async (speed: InferenceSpeedWire): Promise<void> => {
    if (speed === preference.speed) return
    await saveSelection({ providerId, preference: { ...preference, speed } }, 'Failed to save speed')
  }, [preference, providerId, saveSelection])

  return {
    providerId,
    modelName: preference.model || 'Default',
    reasoningConfig: preference.reasoning,
    speedValue: preference.speed,
    modelApplying,
    modelApiAvailable,
    modelLoading: modelApiAvailable && Boolean(providerId) && (catalog.status === 'idle' || catalog.status === 'loading'),
    modelCatalog: catalog.models,
    modelOptions: catalog.modelOptions,
    modelCatalogStatus: catalog.status,
    modelListUnsupportedEndpoint: catalog.modelListUnsupportedEndpoint,
    modelCatalogErrorCode: catalog.errorCode,
    modelCatalogErrorMessage: catalog.errorMessage,
    loadModels,
    hydrateDraft,
    handleModelChange,
    handleSelectModelWithReasoning,
    handleProviderChange,
    handleReasoningChange,
    handleSpeedChange
  }
}

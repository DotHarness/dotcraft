import { useRef, useState } from 'react'
import type { ProviderBackendInfo } from '@dotcraft/sdk/contracts'
import { useT } from '../../../contexts/LocaleContext'
import { addToast } from '../../../stores/toastStore'
import type { WorkspaceResourceScope } from '../../../stores/workspaceResourceScope'
import { createProvider, deleteProvider, ProviderExistsError, updateProvider } from '../providerConfigWrites'
import type { ProviderInfoWire } from '../providerInfo'
import { isSettingsResourceScopeCurrent } from '../useSettingsProviderResources'
import type { ProviderTestResultWire } from './ProviderEditor'
import {
  createProviderDraft,
  isStoredApiKey,
  providerConnectionMode,
  providerDraftFromInfo,
  providerFieldsFromDraft,
  type ProviderDraft,
  type ProviderEditorId
} from './providerDraft'
import { findProviderPreset, newProviderIdentity, providerPresets } from './providerPresets'

interface ProviderEditingOptions {
  providers: ProviderInfoWire[]
  backends: readonly ProviderBackendInfo[] | null
  selectedProviderId: string
  resourceScope: WorkspaceResourceScope | null
  reloadProviders: () => Promise<boolean>
  onCreated: (providerId: string) => Promise<unknown>
  onSignedIn: (providerId: string) => Promise<void>
}

export function useProviderEditing({
  providers,
  backends,
  selectedProviderId,
  resourceScope,
  reloadProviders,
  onCreated,
  onSignedIn
}: ProviderEditingOptions) {
  const t = useT()
  const [draft, setDraft] = useState<ProviderDraft>(createProviderDraft)
  const [editorId, setEditorId] = useState<ProviderEditorId>(null)
  const [testResult, setTestResult] = useState<ProviderTestResultWire | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const editorIdRef = useRef(editorId)
  editorIdRef.current = editorId
  const createdForSignIn = useRef<{ id: string; scope: WorkspaceResourceScope | null } | null>(null)
  const savedProvider = editorId != null && editorId !== '__new__' && editorId !== '__service__'
    ? providers.find((provider) => provider.id === editorId) ?? null
    : null

  function show(id: ProviderEditorId): void {
    editorIdRef.current = id
    setEditorId(id)
    setTestResult(null)
  }

  function create(): void {
    setDraft(createProviderDraft())
    show('__new__')
  }

  function edit(provider: ProviderInfoWire): void {
    setDraft(providerDraftFromInfo(provider))
    show(provider.id)
  }

  async function persist(): Promise<{ id: string; created: boolean } | null> {
    try {
      const fields = providerFieldsFromDraft(draft, savedProvider)
      if (savedProvider) {
        await updateProvider(savedProvider, fields)
        return { id: savedProvider.id, created: false }
      }
      const preset = findProviderPreset(providerPresets(backends ?? [], t), draft.preset)
      if (!preset) return null
      const { id, displayName } = newProviderIdentity(preset, draft, providers)
      await createProvider(id, { ...fields, displayName })
      return { id, created: true }
    } catch (error) {
      if (error instanceof ProviderExistsError) {
        addToast(t('settings.llm.toast.providerIdExists', { providerId: error.providerId }), 'warning')
        await reloadProviders()
      } else {
        addToast(t('settings.llm.toast.saveProviderFailed', { error: errorText(error) }), 'error')
      }
      return null
    }
  }

  async function save(): Promise<void> {
    setSaving(true)
    try {
      const saved = await persist()
      if (!saved) return
      addToast(t(saved.created ? 'settings.llm.toast.providerCreated' : 'settings.llm.toast.providerUpdated'), 'success')
      if (saved.created) await onCreated(saved.id)
      await reloadProviders()
      show(null)
    } finally {
      setSaving(false)
    }
  }

  async function test(): Promise<void> {
    setTesting(true)
    setTestResult(null)
    try {
      const usesDraftKey = providerConnectionMode(draft, backends ?? []) === 'apiKey' &&
        !(savedProvider?.hasApiKey === true && isStoredApiKey(draft))
      const request: Record<string, unknown> = {
        ...(usesDraftKey
          ? {
              apiKey: isStoredApiKey(draft) ? null : draft.apiKey.trim(),
              networkTimeoutSeconds: savedProvider?.networkTimeoutSeconds ?? null
            }
          : { providerId: savedProvider?.id }),
        protocol: draft.protocol,
        backendId: draft.backendId,
        backendSettings: draft.backendSettings,
        endPoint: draft.endPoint.trim() || null
      }
      setTestResult(await window.api.appServer.sendRequest('provider/test', request, 25_000) as ProviderTestResultWire)
    } catch (error) {
      setTestResult({ success: false, protocol: draft.protocol, models: [], errorMessage: errorText(error) })
    } finally {
      setTesting(false)
    }
  }

  async function remove(provider: ProviderInfoWire): Promise<void> {
    if (provider.id.toLowerCase() === selectedProviderId.trim().toLowerCase()) {
      addToast(t('settings.llm.toast.providerInUse'), 'warning')
      return
    }
    setDeleting(true)
    try {
      await deleteProvider(provider.id)
      addToast(t('settings.llm.toast.providerDeleted'), 'success')
      await reloadProviders()
      if (editorIdRef.current === provider.id) show(null)
    } catch (error) {
      addToast(t('settings.llm.toast.deleteProviderFailed', { error: errorText(error) }), 'error')
    } finally {
      setDeleting(false)
    }
  }

  /** Sign-in needs a configured provider, so a new one is saved first and removed by `endSignIn` when no account follows. */
  async function prepareSignIn(): Promise<string | null> {
    setSaving(true)
    try {
      const saved = await persist()
      if (!saved) return null
      createdForSignIn.current = saved.created ? { id: saved.id, scope: resourceScope } : null
      await reloadProviders()
      return saved.id
    } finally {
      setSaving(false)
    }
  }

  async function finishSignIn(providerId: string): Promise<void> {
    if (createdForSignIn.current?.id === providerId) {
      createdForSignIn.current = null
      show(null)
    }
    await onSignedIn(providerId)
  }

  async function endSignIn(providerId: string): Promise<void> {
    const created = createdForSignIn.current
    if (created?.id !== providerId) return
    createdForSignIn.current = null
    if (created.scope && !isSettingsResourceScopeCurrent(created.scope)) return
    setSaving(true)
    try {
      await deleteProvider(providerId)
      await reloadProviders()
    } catch (error) {
      addToast(t('settings.llm.toast.deleteProviderFailed', { error: errorText(error) }), 'error')
    } finally {
      setSaving(false)
    }
  }

  return {
    draft, setDraft, editorId, editorIdRef, savedProvider, testResult, testing, saving, deleting,
    show, create, edit, save, test, remove, prepareSignIn, finishSignIn, endSignIn
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

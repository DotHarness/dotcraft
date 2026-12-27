import type { Dispatch, JSX, SetStateAction } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { SecretInput } from '../../channels/FormShared'
import { Input } from '../../ui/Input'
import type { ProviderInfoWire } from '../providerInfo'
import { ProviderFieldRow } from './ProviderFieldRow'
import {
  isStoredApiKey,
  withDefaultImageGenerationSupport,
  type ProviderDraft
} from './providerDraft'
import { OPENROUTER_BACKEND_ID, OPENROUTER_ENDPOINT } from './providerPresets'

interface ProviderFieldProps {
  draft: ProviderDraft
  setDraft: Dispatch<SetStateAction<ProviderDraft>>
}

export function ProviderKeyRow({
  draft,
  setDraft,
  savedProvider
}: ProviderFieldProps & { savedProvider: ProviderInfoWire | null }): JSX.Element {
  const t = useT()
  return (
    <ProviderFieldRow
      id="settings-provider-api-key"
      label={t(draft.preset === 'custom' ? 'setupWizard.field.apiKeyOptional' : 'settings.llm.field.apiKey')}
      hint={savedProvider?.hasApiKey === true && isStoredApiKey(draft) ? t('settings.llm.field.apiKeyKeepHint') : undefined}
    >
      <SecretInput
        id="settings-provider-api-key"
        value={draft.apiKey}
        onChange={(apiKey) => setDraft((current) => ({ ...current, apiKey }))}
        mono
      />
    </ProviderFieldRow>
  )
}

export function ProviderEndpointRow({ draft, setDraft }: ProviderFieldProps): JSX.Element {
  const t = useT()
  const openRouter = draft.backendId === OPENROUTER_BACKEND_ID
  return (
    <ProviderFieldRow
      id="settings-provider-endpoint"
      label={t('settings.llm.field.endpoint')}
      hint={openRouter ? t('settings.llm.openrouter.endpointHint') : undefined}
    >
      <Input
        id="settings-provider-endpoint"
        type="url"
        value={draft.endPoint}
        onChange={(e) => setDraft((current) => withDefaultImageGenerationSupport({
          ...current,
          endPoint: e.target.value
        }))}
        mono
        placeholder={openRouter ? OPENROUTER_ENDPOINT : 'https://'}
      />
    </ProviderFieldRow>
  )
}

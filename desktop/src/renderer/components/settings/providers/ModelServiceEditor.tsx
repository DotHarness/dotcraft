import { useState, type JSX, type ReactNode } from 'react'
import type { ProviderBackendInfo } from '@dotcraft/sdk/contracts'
import { modelServiceHost, validModelServiceAddress, type ModelServiceState } from '../../../../shared/modelService'
import { useLocale, useT } from '../../../contexts/LocaleContext'
import { usePluginStore } from '../../../stores/pluginStore'
import { describeAppServerError } from '../../../utils/appServerErrorText'
import type { ModelServiceInfo } from '../../../utils/modelServiceInfo'
import { SecretInput } from '../../channels/FormShared'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { Select } from '../../ui/Select'
import { StatusIndicator } from '../../ui/StatusIndicator'
import type { ModelServiceDraft } from '../modelServiceConfigWrites'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import { settingsHintStyle, settingsSectionLabelStyle } from '../settingsTypography'
import { MODEL_SERVICE_PRESET, providerPresetOptions } from './ProviderPresetOptions'
import { findProviderPreset, providerPresets, type ProviderPreset, type ProviderPresetId } from './providerPresets'
import styles from './ProviderEditor.module.css'

const SAVED_CREDENTIAL = '********'

interface ModelServiceEditorProps {
  saved: ModelServiceInfo | null
  backends: readonly ProviderBackendInfo[] | null
  onSelectPreset: (preset: ProviderPreset, presets: readonly ProviderPreset[]) => void
  onSave: (draft: ModelServiceDraft) => Promise<ModelServiceState>
}

export function ModelServiceEditor({ saved, backends, onSelectPreset, onSave }: ModelServiceEditorProps): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const plugins = usePluginStore((state) => state.plugins)
  const presets = providerPresets(backends ?? [], t, plugins)
  const [endpoint, setEndpoint] = useState(saved?.endpoint ?? '')
  const [token, setToken] = useState(saved ? SAVED_CREDENTIAL : '')
  const [displayName, setDisplayName] = useState(saved?.displayName ?? '')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const addressInvalid = endpoint.trim() !== '' && !validModelServiceAddress(endpoint)

  function edit(set: (value: string) => void, value: string): void {
    set(value)
    setProblem(null)
  }

  async function save(): Promise<void> {
    setSaving(true)
    setProblem(null)
    try {
      const state = await onSave({ endpoint, displayName, token: saved && token === SAVED_CREDENTIAL ? null : token })
      if (state !== 'connected') setProblem(t(state === 'unauthorized' ? 'modelService.refused' : 'modelService.unreachable'))
    } catch (error) {
      setProblem(describeAppServerError(locale, error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={styles.editor}>
      {!saved && (
        <SettingsGroup>
          <SettingsRow
            label={t('providerPreset.provider')}
            description={t('providerPreset.modelServiceHint')}
            control={
              <Select
                value={MODEL_SERVICE_PRESET}
                ariaLabel={t('providerPreset.provider')}
                options={providerPresetOptions(presets, t, true)}
                disabled={saving}
                menuMinWidth={320}
                menuAlign="end"
                onValueChange={(value) => {
                  const preset = findProviderPreset(presets, value as ProviderPresetId)
                  if (preset) onSelectPreset(preset, presets)
                }}
              />
            }
          />
        </SettingsGroup>
      )}
      <SettingsGroup title={t('settings.llm.connectionTitle')} flush>
        <div className={styles.stack}>
          <LabelledField
            id="settings-model-service-address"
            label={t('modelService.address')}
            error={addressInvalid ? t('setupWizard.validation.endpoint') : undefined}
          >
            <Input
              id="settings-model-service-address"
              type="url"
              mono
              value={endpoint}
              invalid={addressInvalid}
              disabled={saving}
              placeholder="https://"
              onChange={(event) => edit(setEndpoint, event.target.value)}
            />
          </LabelledField>
          <LabelledField
            id="settings-model-service-credential"
            label={t('modelService.credential')}
            hint={saved ? t('settings.llm.service.credentialHint') : undefined}
          >
            <SecretInput
              id="settings-model-service-credential"
              ariaLabel={t('modelService.credential')}
              mono
              value={token}
              disabled={saving}
              onChange={(value) => edit(setToken, value)}
            />
          </LabelledField>
          <LabelledField id="settings-model-service-name" label={t('settings.llm.field.displayName')}>
            <Input
              id="settings-model-service-name"
              value={displayName}
              disabled={saving}
              placeholder={modelServiceHost(endpoint) || t('settings.llm.service.namePlaceholder')}
              onChange={(event) => edit(setDisplayName, event.target.value)}
            />
          </LabelledField>
        </div>
      </SettingsGroup>
      <div className={styles.footer}>
        <div className={styles.footerStart}>
          {problem && (
            <div role="alert" className={styles.inlineStatus}>
              <StatusIndicator tone="error" />
              <span className={styles.inlineStatusText}>{problem}</span>
            </div>
          )}
        </div>
        <div className={styles.footerActions}>
          <Button
            variant="primary"
            loading={saving}
            disabled={!validModelServiceAddress(endpoint) || !token.trim()}
            onClick={() => void save()}
          >
            {t(saved ? 'settings.llm.service.save' : 'modelService.connect')}
          </Button>
        </div>
      </div>
    </div>
  )
}

function LabelledField({ id, label, hint, error, children }: {
  id: string
  label: string
  hint?: string
  error?: string
  children: ReactNode
}): JSX.Element {
  return (
    <div>
      <label htmlFor={id} style={settingsSectionLabelStyle()}>{label}</label>
      {children}
      {(error || hint) && (
        <div className={styles.hint} style={{ ...settingsHintStyle(false), ...(error ? { color: 'var(--error-text)' } : {}) }}>
          {error ?? hint}
        </div>
      )}
    </div>
  )
}

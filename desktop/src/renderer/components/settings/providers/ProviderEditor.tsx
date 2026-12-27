import { type Dispatch, type JSX, type SetStateAction } from 'react'
import { ListChecks, TestTube2 } from 'lucide-react'
import type { ProviderBackendInfo } from '@dotcraft/sdk/contracts'
import type { DesktopProviderProtocol } from '../../../../shared/providerProtocols'
import { useT } from '../../../contexts/LocaleContext'
import { usePluginStore } from '../../../stores/pluginStore'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { PillSwitch } from '../../ui/PillSwitch'
import { StatusIndicator, type StatusTone } from '../../ui/StatusIndicator'
import { SettingsGroup, SettingsRow } from '../SettingsGroup'
import { SettingsTroubleNotice } from '../SettingsTroubleNotice'
import { Select } from '../../ui/Select'
import { SegmentedControl } from '../ui/SegmentedControl'
import type { ProviderInfoWire } from '../providerInfo'
import { ProviderFieldRow } from './ProviderFieldRow'
import { ProviderEndpointRow, ProviderKeyRow } from './ProviderKeyFields'
import { ProviderPresetMark } from './ProviderPresetMark'
import { MODEL_SERVICE_PRESET, providerPresetOptions } from './ProviderPresetOptions'
import { ProviderAccountRow, ProviderSignInStep } from './ProviderSignIn'
import { useProviderSignIn } from './useProviderSignIn'
import {
  applyProviderApiFormat,
  applyProviderAuthMethod,
  applyProviderPreset,
  canConfigureImageGeneration,
  draftBuiltInProtocol,
  providerConnectionMode,
  providerHasUnsupportedProtocol,
  type ProviderDraft
} from './providerDraft'
import {
  apiFormatOptions,
  endpointHost,
  findProviderPreset,
  newProviderIdentity,
  OPENROUTER_BACKEND_ID,
  providerPresetAuth,
  providerPresets,
  type ProviderPresetId
} from './providerPresets'
import styles from './ProviderEditor.module.css'
import { OpenRouterFields } from './OpenRouterFields'

export interface ProviderTestResultWire {
  success: boolean
  providerId?: string | null
  protocol?: string
  models?: Array<{ id?: string; Id?: string }>
  errorCode?: string
  errorMessage?: string
}

interface ProviderEditorProps {
  draft: ProviderDraft
  setDraft: Dispatch<SetStateAction<ProviderDraft>>
  isNew: boolean
  savedProvider: ProviderInfoWire | null
  providers: readonly ProviderInfoWire[]
  backends: readonly ProviderBackendInfo[] | null
  managementEnabled: boolean
  testing: boolean
  testResult: ProviderTestResultWire | null
  saving: boolean
  deleting: boolean
  onSelectModelService?: () => void
  onTest: () => void
  onSave: () => void
  onDelete: (provider: ProviderInfoWire) => void
  prepareSignIn: () => Promise<string | null>
  onSignedIn: (providerId: string) => void | Promise<void>
  onSignedOut: (providerId: string) => void | Promise<void>
  onSignInEnded: (providerId: string) => void | Promise<void>
}

export function ProviderEditor({
  draft,
  setDraft,
  isNew,
  savedProvider,
  providers,
  backends,
  managementEnabled,
  testing,
  testResult,
  saving,
  deleting,
  onSelectModelService,
  onTest,
  onSave,
  onDelete,
  prepareSignIn,
  onSignedIn,
  onSignedOut,
  onSignInEnded
}: ProviderEditorProps): JSX.Element {
  const t = useT()
  const plugins = usePluginStore((state) => state.plugins)
  const knownBackends = backends ?? []
  const presets = providerPresets(knownBackends, t, plugins)
  const preset = findProviderPreset(presets, draft.preset)
  const auth = preset ? providerPresetAuth(preset, draft.authMethod) : null
  const connectionMode = providerConnectionMode(draft, knownBackends)
  const backendUnavailable = draft.backendId !== null && backends !== null && preset === null
  const savedProtocolUnsupported = savedProvider !== null && providerHasUnsupportedProtocol(savedProvider)
  const presetOptions = providerPresetOptions(presets, t, isNew && onSelectModelService != null)
  if (!preset && draft.backendId) {
    presetOptions.push({
      value: draft.preset,
      label: draft.backendId,
      description: t('settings.llm.providerBackendUnavailable'),
      icon: <ProviderPresetMark mark={null} />,
      disabled: true
    })
  }
  const authOptions = preset?.auth.map((item) => ({ value: item.method, label: item.label })) ?? []
  const custom = draft.preset === 'custom'
  const needsSignIn = connectionMode === 'signIn'
  const showImageGeneration = (custom || savedProvider !== null) && canConfigureImageGeneration(draft)
  const mark = <ProviderPresetMark mark={preset?.mark ?? null} iconUrl={preset?.iconUrl} />
  const signIn = useProviderSignIn({
    providerId: needsSignIn ? savedProvider?.id ?? null : null,
    backendId: draft.backendId,
    initialAuthenticated: savedProvider?.isAuthenticated,
    method: draft.authMethod,
    prepare: prepareSignIn,
    onSignedIn,
    onSignedOut,
    onSignInEnded
  })

  function selectPreset(value: string): void {
    if (value === MODEL_SERVICE_PRESET) {
      onSelectModelService?.()
      return
    }
    const next = findProviderPreset(presets, value as ProviderPresetId)
    if (!next) return
    setDraft((current) => applyProviderPreset(current, next))
  }

  function selectAuthMethod(method: string): void {
    if (preset) setDraft((current) => applyProviderAuthMethod(current, preset, method))
  }

  if (signIn.pending) {
    return <ProviderSignInStep signIn={signIn} name={preset?.label ?? draft.backendId ?? ''} mark={mark} />
  }

  return (
    <div className={styles.editor}>
      <SettingsGroup>
        <SettingsRow
          label={t('providerPreset.provider')}
          description={preset?.hint}
          control={
            <Select
              value={draft.preset}
              ariaLabel={t('providerPreset.provider')}
              options={presetOptions}
              menuMinWidth={320}
              menuAlign="end"
              onValueChange={selectPreset}
            />
          }
        />
        {authOptions.length > 1 && auth && (
          <SettingsRow
            label={t('providerPreset.authMethod')}
            control={authOptions.length <= 3
              ? (
                  <SegmentedControl
                    value={auth.method}
                    ariaLabel={t('providerPreset.authMethod')}
                    options={authOptions}
                    onChange={selectAuthMethod}
                  />
                )
              : (
                  <Select
                    value={auth.method}
                    ariaLabel={t('providerPreset.authMethod')}
                    options={authOptions}
                    onValueChange={selectAuthMethod}
                  />
                )}
          />
        )}
        {savedProtocolUnsupported && savedProvider && (
          <SettingsRow
            label={t('settings.llm.providerProtocolUnsupported', { protocol: savedProvider.protocol || 'unknown' })}
            description={t('settings.llm.providerProtocolUnsupportedHint', { protocol: savedProvider.protocol || 'unknown' })}
            control={<StatusIndicator tone="warning" label={savedProvider.protocol || 'unknown'} />}
          />
        )}
        {custom && <ProviderEndpointRow draft={draft} setDraft={setDraft} />}
        {custom && (
          <SettingsRow
            label={t('providerPreset.apiFormat')}
            control={
              <Select<DesktopProviderProtocol>
                value={draftBuiltInProtocol(draft)}
                ariaLabel={t('providerPreset.apiFormat')}
                options={apiFormatOptions(t)}
                onValueChange={(protocol) => setDraft((current) => applyProviderApiFormat(current, protocol))}
              />
            }
          />
        )}
        {connectionMode === 'apiKey' && (
          <ProviderKeyRow draft={draft} setDraft={setDraft} savedProvider={savedProvider} />
        )}
        {needsSignIn && savedProvider && (
          <ProviderAccountRow
            signIn={signIn}
            unavailable={backendUnavailable}
            disabled={!managementEnabled || saving}
          />
        )}
        <ProviderFieldRow id="settings-provider-display-name" label={t('settings.llm.field.displayName')}>
          <Input
            id="settings-provider-display-name"
            value={draft.displayName}
            onChange={(e) => {
              const displayName = e.target.value
              setDraft((current) => ({ ...current, displayName }))
            }}
            placeholder={savedProvider?.id
              ?? (preset ? newProviderIdentity(preset, { ...draft, displayName: '' }, providers).displayName : undefined)}
          />
        </ProviderFieldRow>
        {showImageGeneration && (
          <SettingsRow
            label={t('settings.llm.field.imageGeneration')}
            description={t('settings.llm.field.imageGenerationHint')}
            controlMinWidth={48}
            control={
              <PillSwitch
                checked={draft.supportsImageGeneration}
                aria-label={t('settings.llm.field.imageGeneration')}
                onChange={(supportsImageGeneration) => {
                  setDraft((current) => ({
                    ...current,
                    supportsImageGeneration,
                    supportsImageGenerationTouched: true
                  }))
                }}
              />
            }
          />
        )}
      </SettingsGroup>

      {signIn.error && needsSignIn && (
        <SettingsTroubleNotice message={t('settings.llm.signIn.failed', { error: signIn.error })} />
      )}

      {savedProvider && draft.backendId === OPENROUTER_BACKEND_ID && (
        <OpenRouterFields draft={draft} setDraft={setDraft} provider={savedProvider} />
      )}

      <div className={styles.footer}>
        <div className={styles.footerStart}>
          {savedProvider && (
            <Button
              variant="danger"
              onClick={() => onDelete(savedProvider)}
              disabled={deleting || saving}
            >
              {deleting ? t('settings.llm.deletingProvider') : t('settings.llm.deleteProvider')}
            </Button>
          )}
          <ProviderTestStatus testing={testing} result={testResult} />
        </div>
        <div className={styles.footerActions}>
          {(savedProvider || connectionMode === 'apiKey') && (
            <Button
              onClick={onTest}
              disabled={testing || !managementEnabled}
              iconLeft={<TestTube2 size={14} aria-hidden="true" />}
            >
              {testing ? t('settings.llm.testingProvider') : t('settings.llm.testProvider')}
            </Button>
          )}
          {isNew && needsSignIn ? (
            <Button
              variant="primary"
              onClick={() => void signIn.signIn()}
              loading={saving}
              disabled={!managementEnabled || backendUnavailable}
            >
              {t('settings.llm.signIn.signIn')}
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={onSave}
              disabled={saving || !managementEnabled || (isNew && custom && !endpointHost(draft.endPoint))}
              iconLeft={<ListChecks size={14} aria-hidden="true" />}
            >
              {saving
                ? t('settings.llm.savingProvider')
                : isNew
                  ? t('settings.llm.createProvider')
                  : t('settings.llm.updateProvider')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

function ProviderTestStatus({ testing, result }: { testing: boolean; result: ProviderTestResultWire | null }): JSX.Element | null {
  const t = useT()
  if (testing) {
    return (
      <div role="status" aria-live="polite" className={styles.inlineStatus}>
        <StatusIndicator tone="pending" />
        <span className={styles.inlineStatusText}>{t('settings.llm.testRunningInline')}</span>
      </div>
    )
  }
  if (!result) return null
  const unsupported = result.errorCode === 'EndpointNotSupported'
  const tone: StatusTone = result.success ? 'success' : unsupported ? 'warning' : 'error'
  const message = result.success
    ? t('settings.llm.testSuccessInline', { count: result.models?.length ?? 0 })
    : unsupported
      ? t('settings.llm.testUnsupportedInline')
      : t('settings.llm.testFailedInline', {
          error: result.errorMessage ?? result.errorCode ?? t('settings.llm.unknownError')
        })
  return (
    <ActionTooltip label={message} wrapperStyle={{ display: 'block', minWidth: 0, overflow: 'hidden', flexShrink: 1 }}>
      <div role="status" aria-live="polite" className={styles.inlineStatus}>
        <StatusIndicator tone={tone} />
        <span className={styles.inlineStatusText}>{message}</span>
      </div>
    </ActionTooltip>
  )
}

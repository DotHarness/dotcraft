import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { Check, Plus } from 'lucide-react'
import type {
  WorkspaceSetupProviderDraft,
  WorkspaceSetupProviderSummary
} from '../../../preload/api.d'
import type { DesktopProviderProtocol } from '../../../shared/providerProtocols'
import { useT } from '../../contexts/LocaleContext'
import { SecretInput } from '../channels/FormShared'
import { ProviderPresetMark } from '../settings/providers/ProviderPresetMark'
import {
  apiFormatOptions,
  endpointHost,
  findProviderPreset,
  newProviderIdentity,
  presetConnection,
  providerPresetAuth,
  providerPresetIdFor,
  type ProviderPreset,
  type ProviderPresetId
} from '../settings/providers/providerPresets'
import { SegmentedControl } from '../settings/ui/SegmentedControl'
import { SettingsSelect } from '../settings/ui/SettingsSelect'
import { Input } from '../ui/Input'
import { SetupField } from './SetupField'

export type SetupAccessChoice = ProviderPresetId | 'modelService' | `saved:${string}`
export type SetupSignInState = { phase: 'idle' } | { phase: 'pending' } | { phase: 'signedIn' } | { phase: 'failed'; message: string }
export type SetupConnections = Partial<Record<ProviderPresetId, WorkspaceSetupProviderDraft>>

export function isSavedChoice(choice: SetupAccessChoice): choice is `saved:${string}` {
  return choice.startsWith('saved:')
}

export function initialConnections(
  presets: readonly ProviderPreset[]
): SetupConnections {
  return Object.fromEntries(presets.map((preset) => {
    const connection = presetConnection(preset)
    const draft: WorkspaceSetupProviderDraft = {
      id: '',
      displayName: '',
      protocol: connection.protocol,
      backendId: connection.backendId,
      apiKey: '',
      endPoint: connection.endPoint,
      authMethod: connection.authMethod
    }
    return [preset.id, draft]
  }))
}

export function setupAuthMode(preset: ProviderPreset, draft: WorkspaceSetupProviderDraft): ProviderPreset['auth'][number]['mode'] {
  return providerPresetAuth(preset, draft.authMethod ?? '').mode
}

export function finalDraft(
  preset: ProviderPreset,
  draft: WorkspaceSetupProviderDraft,
  providers: WorkspaceSetupProviderSummary[]
): WorkspaceSetupProviderDraft {
  return {
    ...draft,
    ...newProviderIdentity(preset, draft, providers),
    apiKey: draft.apiKey.trim(),
    endPoint: draft.endPoint.trim()
  }
}

export function connectionValid(preset: ProviderPreset, draft: WorkspaceSetupProviderDraft, signIn: SetupSignInState): boolean {
  if (setupAuthMode(preset, draft) === 'signIn') return signIn.phase === 'signedIn'
  return endpointHost(draft.endPoint) !== '' && (preset.id === 'custom' || draft.apiKey.trim().length > 0)
}

export function SetupChoiceRow({
  selected,
  mark,
  title,
  hint,
  aside,
  onSelect,
  children
}: {
  selected: boolean
  mark: ReactNode
  title: string
  hint: string
  aside?: ReactNode
  onSelect(): void
  children?: ReactNode
}): JSX.Element {
  const rowRef = useRef<HTMLDivElement | null>(null)
  const hasBody = children != null
  useEffect(() => {
    if (selected && hasBody) rowRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [hasBody, selected])
  return (
    <div className="workspace-setup__choice" data-selected={selected || undefined} ref={rowRef}>
      <button type="button" role="radio" aria-checked={selected} className="workspace-setup__choice-head" onClick={onSelect}>
        {mark}
        <span className="workspace-setup__row-text">
          <span className="workspace-setup__row-title">{title}</span>
          <span className="workspace-setup__row-hint">{hint}</span>
        </span>
        {aside}
        <span className="workspace-setup__radio" aria-hidden="true" />
      </button>
      {selected && children ? <div className="workspace-setup__choice-body">{children}</div> : null}
    </div>
  )
}

function PresetMark({ preset }: { preset: ProviderPreset | null }): JSX.Element {
  return (
    <span className="workspace-setup__mark">
      <ProviderPresetMark mark={preset?.mark ?? null} />
    </span>
  )
}

export function SetupAccessSection({
  presets,
  providers,
  defaultProviderId,
  access,
  showMore,
  connections,
  signIn,
  modelServiceFields,
  onShowMore,
  onSelect,
  onUpdate
}: {
  presets: readonly ProviderPreset[]
  providers: WorkspaceSetupProviderSummary[]
  defaultProviderId: string | null
  access: SetupAccessChoice
  showMore: boolean
  connections: SetupConnections
  signIn: SetupSignInState
  modelServiceFields?: ReactNode
  onShowMore(): void
  onSelect(choice: SetupAccessChoice): void
  onUpdate(preset: ProviderPresetId, partial: Partial<WorkspaceSetupProviderDraft>): void
}): JSX.Element {
  const t = useT()
  const hasSaved = providers.length > 0
  const focusChoices = useRef(false)
  const choicesRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!showMore || !focusChoices.current) return
    focusChoices.current = false
    choicesRef.current?.querySelector('button')?.focus()
  }, [showMore])
  const choices = (
    <div className="workspace-setup__group" role="radiogroup" aria-label={t('setupWizard.access.add')} ref={choicesRef}>
      {presets.map((preset) => {
        const draft = connections[preset.id]
        return (
          <Fragment key={preset.id}>
            {preset.id === 'custom' && modelServiceFields && (
              <SetupChoiceRow
                selected={access === 'modelService'}
                mark={<PresetMark preset={null} />}
                title={t('providerPreset.modelService')}
                hint={t('providerPreset.modelServiceHint')}
                onSelect={() => onSelect('modelService')}
              >
                {modelServiceFields}
              </SetupChoiceRow>
            )}
            <SetupChoiceRow
              selected={access === preset.id}
              mark={<PresetMark preset={preset} />}
              title={preset.label}
              hint={preset.hint}
              onSelect={() => onSelect(preset.id)}
            >
              {draft && (
                <PresetConnectionBody
                  preset={preset}
                  draft={draft}
                  providers={providers}
                  signIn={signIn}
                  onUpdate={(partial) => onUpdate(preset.id, partial)}
                />
              )}
            </SetupChoiceRow>
          </Fragment>
        )
      })}
    </div>
  )
  return (
    <div className="workspace-setup__stack">
      {hasSaved && (
        <section>
          <h2 className="workspace-setup__group-label">{t('setupWizard.access.saved')}</h2>
          <div className="workspace-setup__group">
            <div role="radiogroup" aria-label={t('setupWizard.access.saved')}>
              {providers.map((provider) => {
                const preset = findProviderPreset(presets, providerPresetIdFor(provider))
                const auth = preset ? providerPresetAuth(preset, provider.authMethod ?? '') : null
                return (
                  <SetupChoiceRow
                    key={provider.id}
                    selected={access === `saved:${provider.id}`}
                    mark={<PresetMark preset={preset} />}
                    title={provider.displayName}
                    hint={provider.serviceName ?? [preset?.label ?? provider.backendId, auth?.label].filter(Boolean).join(' · ')}
                    aside={provider.id === defaultProviderId
                      ? <span className="workspace-setup__tag">{t('setupWizard.access.savedDefault')}</span>
                      : undefined}
                    onSelect={() => onSelect(`saved:${provider.id}`)}
                  />
                )
              })}
            </div>
            {!showMore && (
              <div className="workspace-setup__choice">
                <button
                  type="button"
                  className="workspace-setup__choice-head"
                  onClick={() => {
                    focusChoices.current = true
                    onShowMore()
                  }}
                >
                  <span className="workspace-setup__mark"><Plus size={16} aria-hidden="true" /></span>
                  <span className="workspace-setup__row-title">{t('setupWizard.access.add')}</span>
                </button>
              </div>
            )}
          </div>
        </section>
      )}
      {!hasSaved && choices}
      {hasSaved && showMore && (
        <section>
          <h2 className="workspace-setup__group-label">{t('setupWizard.access.add')}</h2>
          {choices}
        </section>
      )}
    </div>
  )
}

function PresetConnectionBody({
  preset,
  draft,
  providers,
  signIn,
  onUpdate
}: {
  preset: ProviderPreset
  draft: WorkspaceSetupProviderDraft
  providers: WorkspaceSetupProviderSummary[]
  signIn: SetupSignInState
  onUpdate(partial: Partial<WorkspaceSetupProviderDraft>): void
}): JSX.Element {
  const t = useT()
  const auth = providerPresetAuth(preset, draft.authMethod ?? '')
  return (
    <div className="workspace-setup__fields">
      {preset.auth.length > 1 && (
        <div>
          <SegmentedControl
            value={auth.method}
            ariaLabel={t('providerPreset.authMethod')}
            options={preset.auth.map((item) => ({ value: item.method, label: item.label }))}
            onChange={(authMethod) => onUpdate({ authMethod, apiKey: '' })}
          />
        </div>
      )}
      {auth.mode === 'signIn'
        ? <SignInStatus signIn={signIn} />
        : <ConnectionFields preset={preset} draft={draft} providers={providers} onUpdate={onUpdate} />}
    </div>
  )
}

function SignInStatus({ signIn }: { signIn: SetupSignInState }): JSX.Element {
  const t = useT()
  if (signIn.phase === 'signedIn') {
    return (
      <div className="workspace-setup__status" data-level="success">
        <Check size={14} strokeWidth={2.4} aria-hidden="true" />
        {t('setupWizard.access.signedIn')}
      </div>
    )
  }
  if (signIn.phase === 'failed') {
    return (
      <div className="workspace-setup__status" data-level="error" role="alert">
        {t('setupWizard.access.signInFailed', { error: signIn.message })}
      </div>
    )
  }
  return (
    <div className="workspace-setup__status">
      {signIn.phase === 'pending' ? t('setupWizard.access.signInWaiting') : t('setupWizard.access.signInBody')}
    </div>
  )
}

function ConnectionFields({
  preset,
  draft,
  providers,
  onUpdate
}: {
  preset: ProviderPreset
  draft: WorkspaceSetupProviderDraft
  providers: WorkspaceSetupProviderSummary[]
  onUpdate(partial: Partial<WorkspaceSetupProviderDraft>): void
}): JSX.Element {
  const t = useT()
  const custom = preset.id === 'custom'
  const endpointInvalid = draft.endPoint.trim().length > 0 && !endpointHost(draft.endPoint)
  return (
    <>
      {custom && (
        <>
          <SetupField label={t('setupWizard.field.endpoint')} error={endpointInvalid ? t('setupWizard.validation.endpoint') : null}>
            <Input
              value={draft.endPoint}
              invalid={endpointInvalid}
              placeholder="https://"
              onChange={(event) => onUpdate({ endPoint: event.target.value })}
              mono
            />
          </SetupField>
          <SetupField label={t('providerPreset.apiFormat')}>
            <SettingsSelect<DesktopProviderProtocol>
              value={draft.protocol as DesktopProviderProtocol}
              ariaLabel={t('providerPreset.apiFormat')}
              style={{ width: '100%' }}
              onValueChange={(protocol) => onUpdate({ protocol })}
              options={apiFormatOptions(t)}
            />
          </SetupField>
        </>
      )}
      <SetupField label={custom ? t('setupWizard.field.apiKeyOptional') : t('setupWizard.field.apiKey')}>
        <SecretInput
          value={draft.apiKey}
          ariaLabel={t('setupWizard.field.apiKey')}
          placeholder={preset.id === 'anthropic' ? 'sk-ant-…' : preset.id === 'google' ? 'AIza…' : 'sk-…'}
          onChange={(apiKey) => onUpdate({ apiKey })}
          mono
        />
      </SetupField>
      {custom && (
        <SetupField label={t('settings.llm.field.displayName')}>
          <Input
            value={draft.displayName}
            placeholder={newProviderIdentity(preset, { ...draft, displayName: '' }, providers).displayName}
            onChange={(event) => onUpdate({ displayName: event.target.value })}
          />
        </SetupField>
      )}
    </>
  )
}

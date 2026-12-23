import { useEffect, useMemo, type Dispatch, type JSX, type SetStateAction } from 'react'
import { Hand, OctagonAlert } from 'lucide-react'
import type { ModelPreference, ModelSelection } from '../../../shared/modelPreference'
import { useT } from '../../contexts/LocaleContext'
import { useModelCatalog } from '../../hooks/useModelCatalog'
import { useConfig } from '../../stores/configStore'
import { useProvidersStore } from '../../stores/providersStore'
import {
  resolveConcreteApprovalPolicyFromConfig,
  resolveVisibleApprovalPolicy,
  resolveWorkspaceProviderFromConfig
} from '../../utils/workspaceCoreConfig'
import { readWorkspacePreference } from '../conversation/composerModelConfiguration'
import { createCatalogDefaultPreference } from '../conversation/PreferenceModelPicker'
import { DefaultModelField } from '../settings/panels/subAgentModels/DefaultModelField'
import { normalizeProviderList } from '../settings/providerInfo'
import { SettingsGroup, SettingsRow } from '../settings/SettingsGroup'
import { SettingsSelect, type SettingsSelectOption } from '../settings/ui/SettingsSelect'
import { PillSwitch } from '../ui/PillSwitch'
import { FieldAnchor } from './AgentEditingCursor'
import {
  APPROVAL_OPTIONS,
  DENY_APPROVAL_LABEL_KEY,
  MEMORY_OPTIONS,
  type AgentProviderPreference,
  type ApprovalPolicy,
  type MemoryChoice,
  type ProfileDraft
} from './agentProfileDraft'

interface AgentBuilderDetailsSectionProps {
  draft: ProfileDraft
  setDraft: Dispatch<SetStateAction<ProfileDraft>>
  preview: boolean
}

function toAgentProviderPreference(
  providerId: string,
  preference: ModelPreference
): AgentProviderPreference {
  return {
    providerId,
    model: preference.model,
    reasoning: {
      enabled: preference.reasoning.enabled,
      effort: preference.reasoning.effort
    },
    speed: preference.speed
  }
}

function toModelSelection(preference: AgentProviderPreference | null): ModelSelection | null {
  if (!preference) return null
  return {
    providerId: preference.providerId,
    preference: {
      model: preference.model,
      reasoning: {
        enabled: preference.reasoning.enabled,
        effort: preference.reasoning.effort,
        output: 'full'
      },
      speed: preference.speed
    }
  }
}

export function AgentBuilderDetailsSection({
  draft,
  setDraft,
  preview
}: AgentBuilderDetailsSectionProps): JSX.Element {
  const t = useT()
  const config = useConfig()
  const providerList = useProvidersStore((s) => s.listResult)
  const providerStatus = useProvidersStore((s) => s.status)
  const providers = useMemo(() => normalizeProviderList(providerList), [providerList])

  useEffect(() => {
    void useProvidersStore.getState().reload()
  }, [])

  const mainProviderId = resolveWorkspaceProviderFromConfig(config ?? {})
  const rememberedPreference = readWorkspacePreference(config ?? {}, mainProviderId)
  const mainCatalog = useModelCatalog(mainProviderId, Boolean(mainProviderId && !rememberedPreference))
  const mainPreference = rememberedPreference ?? createCatalogDefaultPreference(mainCatalog.models[0], '')
  const currentModelSelection = useMemo(
    () => toModelSelection(draft.providerPreference),
    [draft.providerPreference]
  )

  const workspaceApprovalDefault = resolveConcreteApprovalPolicyFromConfig(config ?? {})
  const authoredApprovalPolicy = draft.permissions.approvalPolicy
  const approvalValue: ApprovalPolicy = authoredApprovalPolicy === 'deny'
    ? 'deny'
    : resolveVisibleApprovalPolicy(authoredApprovalPolicy, workspaceApprovalDefault)
  const approvalOptions = useMemo<SettingsSelectOption<ApprovalPolicy>[]>(() => {
    const options: SettingsSelectOption<ApprovalPolicy>[] = APPROVAL_OPTIONS.map((option) => ({
      value: option.value,
      label: t(option.labelKey),
      description: t(option.descriptionKey),
      icon: option.value === 'autoApprove'
        ? <OctagonAlert size={15} strokeWidth={1.9} />
        : <Hand size={15} strokeWidth={1.9} />
    }))
    // A profile that still denies keeps that answer visible, and inert, until the person answers.
    if (authoredApprovalPolicy === 'deny') {
      options.push({ value: 'deny', label: t(DENY_APPROVAL_LABEL_KEY), disabled: true })
    }
    return options
  }, [authoredApprovalPolicy, t])

  const memoryOptions = useMemo<SettingsSelectOption<MemoryChoice>[]>(() => MEMORY_OPTIONS
    .map((option) => ({ value: option.value, label: t(option.labelKey), description: t(option.descriptionKey) })), [t])
  const memoryDescription = memoryOptions.find((option) => option.value === draft.memory)?.description

  return (
    <SettingsGroup>
      <SettingsRow>
        <FieldAnchor field="providerPreference" className="agent-builder-detail-model">
          <DefaultModelField
            kind="agent"
            current={currentModelSelection}
            mainProviderId={mainProviderId}
            mainPreference={mainPreference}
            providers={providers}
            showProviderTrouble={providerStatus === 'ready'}
            disabled={preview}
            persist={(next) => {
              setDraft((current) => ({
                ...current,
                providerPreference: next ? toAgentProviderPreference(next.providerId, next.preference) : null
              }))
            }}
          />
        </FieldAnchor>
      </SettingsRow>
      <SettingsRow
        label={t('agentBuilder.delegation.label')}
        description={t('agentBuilder.delegation.description')}
        control={(
          <FieldAnchor field="tools.agentControl" className="agent-builder-detail-toggle">
            <PillSwitch
              checked={draft.tools.agentControl === 'full'}
              onChange={(checked) => setDraft((d) => ({
                ...d,
                tools: { ...d.tools, agentControl: checked ? 'full' : 'disabled' }
              }))}
              disabled={preview}
              aria-label={t('agentBuilder.delegation.label')}
            />
          </FieldAnchor>
        )}
      />
      <SettingsRow
        label={t('agentBuilder.approval.label')}
        description={t('agentBuilder.approval.description')}
        controlMinWidth={200}
        control={(
          <FieldAnchor field="approval" className="agent-builder-detail-control">
            <SettingsSelect<ApprovalPolicy>
              value={approvalValue}
              onValueChange={(v) => setDraft((d) => ({ ...d, permissions: { ...d.permissions, approvalPolicy: v } }))}
              disabled={preview}
              style={{ width: '100%' }}
              valueProps={{ 'data-agent-builder-marker-target': '' }}
              options={approvalOptions}
              ariaLabel={t('agentBuilder.approval.label')}
            />
          </FieldAnchor>
        )}
      />
      <SettingsRow
        label={t('agentBuilder.memory.label')}
        description={memoryDescription}
        controlMinWidth={200}
        control={(
          <SettingsSelect<MemoryChoice>
            value={draft.memory}
            onValueChange={(memory) => setDraft((d) => ({ ...d, memory }))}
            disabled={preview}
            style={{ width: '100%' }}
            options={memoryOptions}
            ariaLabel={t('agentBuilder.memory.label')}
          />
        )}
      />
    </SettingsGroup>
  )
}

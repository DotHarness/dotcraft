import { RotateCcw } from 'lucide-react'
import type { JSX } from 'react'
import type { MessageKey } from '../../../../shared/locales'
import { useT } from '../../../contexts/LocaleContext'
import { SettingsGroup, SettingsRow } from '../../settings/SettingsGroup'
import { Button } from '../../ui/Button'
import { requestConfirmDialog } from '../../ui/ConfirmDialog'
import { IconButton } from '../../ui/IconButton'
import type { MemoryClient } from '../data/client'
import { POLICY_SETTINGS, settingEdit, type PolicyOrigin, type PolicySetting, type PolicyState } from './policy'
import { usePolicyWrite } from './usePolicyWrite'
import styles from './policy.module.css'

const MODIFIED_KEYS: Partial<Record<PolicyOrigin, MessageKey>> = {
  user: 'memory.policy.modified.user',
  workspace: 'memory.policy.modified.workspace'
}

export function PolicyGroup({ client, state, onEdit, onChanged }: {
  client: MemoryClient
  state: PolicyState
  onEdit(setting: PolicySetting): void
  onChanged(): void
}): JSX.Element {
  const t = useT()
  const { busy, write } = usePolicyWrite(client, onChanged)
  const hasCustomizations = POLICY_SETTINGS.some((setting) => state.origins[setting] !== 'default')

  const restoreAll = async (): Promise<void> => {
    const confirmed = await requestConfirmDialog({
      title: t('memory.policy.restoreAllTitle'),
      message: t('memory.policy.restoreAllMessage'),
      confirmLabel: t('memory.policy.restore')
    }).result
    if (!confirmed) return
    for (const layer of ['workspace', 'user'] as const) {
      const edits = POLICY_SETTINGS
        .filter((setting) => state.layers[layer]?.values[setting] !== undefined)
        .map((setting) => settingEdit(setting, null))
      if (edits.length > 0 && await write(state.layers[layer], edits) !== 'saved') return
    }
  }

  const row = (setting: PolicySetting): JSX.Element => {
    const modified = MODIFIED_KEYS[state.origins[setting]]
    return (
      <SettingsRow
        key={setting}
        label={(
          <>
            {t(`memory.policy.setting.${setting}` as const)}
            {modified ? <span className={styles.qualifier}>{t(modified)}</span> : null}
          </>
        )}
        description={t(`memory.policy.setting.${setting}.description` as const)}
        control={<Button variant="secondary" size="sm" onClick={() => onEdit(setting)}>{t('memory.policy.edit')}</Button>}
      />
    )
  }

  return (
    <SettingsGroup
      title={t('memory.policy.title')}
      headerAction={(
        <span style={{ display: 'inline-flex', visibility: hasCustomizations ? 'visible' : 'hidden' }} aria-hidden={!hasCustomizations}>
          <IconButton
            icon={<RotateCcw size={14} />}
            label={t('memory.policy.restoreAll')}
            tooltipLabel={t('memory.policy.restoreAll')}
            disabled={busy || !hasCustomizations}
            onClick={() => void restoreAll()}
          />
        </span>
      )}
    >
      {row('types')}
      {row('saveGuidance')}
      {row('consolidationGuidance')}
    </SettingsGroup>
  )
}

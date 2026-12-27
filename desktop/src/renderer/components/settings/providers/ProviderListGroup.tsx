import type { JSX } from 'react'
import { Plus } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import { Button } from '../../ui/Button'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from '../SettingsGroup'
import { ProviderRows, type ProviderRowsProps } from './ProviderRows'

interface ProviderListGroupProps extends Omit<ProviderRowsProps, 'onEdit'> {
  providersLoading: boolean
  editingEnabled: boolean
  onEdit: NonNullable<ProviderRowsProps['onEdit']>
  onAdd: () => void
}

export function ProviderListGroup({ providersLoading, editingEnabled, onEdit, onAdd, ...rows }: ProviderListGroupProps): JSX.Element {
  const t = useT()
  const { providers } = rows
  const countLabel = providers.length === 1
    ? t('settings.llm.providersCount.one', { count: providers.length })
    : t('settings.llm.providersCount.other', { count: providers.length })

  return (
    <SettingsGroup
      title={t('settings.llm.providersTitle')}
      description={providersLoading ? t('settings.llm.providersLoading') : countLabel}
      headerAction={
        <Button variant="primary" iconLeft={<Plus size={15} aria-hidden />} disabled={!editingEnabled} onClick={onAdd}>
          {t('settings.llm.addProvider')}
        </Button>
      }
      flush={!providersLoading && providers.length > 0}
    >
      {providersLoading && <SettingsEmptyRow>{t('settings.llm.providersLoading')}</SettingsEmptyRow>}

      {!providersLoading && providers.length === 0 && (
        <SettingsRow label={t('settings.llm.emptyProvidersTitle')} description={t('settings.llm.emptyProvidersHint')} />
      )}

      {!providersLoading && providers.length > 0 && <ProviderRows {...rows} onEdit={editingEnabled ? onEdit : undefined} />}
    </SettingsGroup>
  )
}

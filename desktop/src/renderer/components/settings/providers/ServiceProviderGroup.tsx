import { useRef, useState, type JSX } from 'react'
import { Pencil, Unplug } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import type { ModelServiceInfo } from '../../../utils/modelServiceInfo'
import { Button } from '../../ui/Button'
import { ContextMenu, type ContextMenuPosition } from '../../ui/ContextMenu'
import { MoreActionsButton } from '../../ui/MoreActionsButton'
import { SettingsGroup } from '../SettingsGroup'
import { ProviderRows, type ProviderRowsProps } from './ProviderRows'

const MENU_WIDTH = 200

interface ServiceProviderGroupProps extends Omit<ProviderRowsProps, 'onEdit'> {
  service: ModelServiceInfo
  editingEnabled: boolean
  onEditConnection: () => void
  onDisconnect: () => void
}

export function ServiceProviderGroup({
  service,
  editingEnabled,
  onEditConnection,
  onDisconnect,
  ...rows
}: ServiceProviderGroupProps): JSX.Element {
  const t = useT()
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  return (
    <SettingsGroup
      title={service.name}
      description={
        <>
          {service.displayName ? service.host : t('providerPreset.modelService')}
          {service.state !== 'connected' && (
            <>
              {' '}
              <span style={{ marginInlineStart: 5, color: 'var(--warning-text)' }}>
                {t(service.state === 'unauthorized' ? 'settings.llm.service.refused' : 'settings.llm.service.unavailable')}
              </span>
            </>
          )}
        </>
      }
      headerAction={editingEnabled && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {service.state === 'unauthorized' && (
            <Button variant="secondary" onClick={onEditConnection}>{t('settings.llm.service.updateCredential')}</Button>
          )}
          <MoreActionsButton
            ref={trigger}
            label={t('settings.llm.service.actionsAria', { name: service.name })}
            open={menu != null}
            size={28}
            onClick={() => {
              const rect = trigger.current?.getBoundingClientRect()
              setMenu(menu || !rect ? null : { x: rect.right - MENU_WIDTH, y: rect.bottom + 6 })
            }}
          />
          {menu && (
            <ContextMenu
              position={menu}
              onClose={() => setMenu(null)}
              ignoreOutsidePress={(event) => trigger.current?.contains(event.target as Node) === true}
              items={[
                { label: t('settings.llm.service.edit'), icon: <Pencil size={14} />, onClick: onEditConnection },
                { label: t('settings.llm.service.disconnect'), icon: <Unplug size={14} />, danger: true, onClick: onDisconnect }
              ]}
            />
          )}
        </div>
      )}
      flush
    >
      <ProviderRows {...rows} />
    </SettingsGroup>
  )
}

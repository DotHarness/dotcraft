import type { CSSProperties, JSX } from 'react'
import { Eraser, WandSparkles } from 'lucide-react'
import { DecorationSwatch } from '@dotcraft/avatar/react'
import { itemOf, rarityMeta, type ItemId, type Rarity } from '@dotcraft/avatar'
import type { MessageKey } from '../../../../../shared/locales'
import type { PetSettings } from '../../../../../shared/pet'
import { useT } from '../../../../contexts/LocaleContext'
import { showExchangeToast } from '../../../../pet/findToast'
import { EXCHANGE_COUNT, exchangeTarget, fillTray, trayValid } from '../../../../pet/petModel'
import { usePetStore } from '../../../../pet/petStore'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { SettingsGroup } from '../../SettingsGroup'
import { PetItemButton } from './PetItemCard'

const rarityStyle = (id: ItemId): CSSProperties => ({ '--pet-rarity': rarityMeta[itemOf(id).rarity].color } as CSSProperties)

interface PetExchangeGroupProps {
  settings: PetSettings
  tray: readonly ItemId[]
  onTray: (tray: ItemId[]) => void
}

export function PetExchangeGroup({ settings, tray, onTray }: PetExchangeGroupProps): JSX.Element {
  const t = useT()
  const exchange = usePetStore((state) => state.exchange)
  const { bag, outfit } = settings
  const rarity: Rarity = tray.length ? itemOf(tray[0]).rarity : 'common'
  const filled = fillTray(bag, outfit, tray)
  const rarityLabel = (value: Rarity): string => t(`settings.pet.rarity.${value}` as MessageKey)
  const nameOf = (id: ItemId): string => t(`pet.item.${id}.name` as MessageKey)
  const trade = (): void => {
    const id = exchange(tray)
    if (!id) return
    onTray([])
    showExchangeToast(id)
  }
  return (
    <SettingsGroup title={t('settings.pet.exchange.title')} description={t('settings.pet.exchange.description')} flush>
      <div className="pet-settings-exchange">
        <div className="pet-settings-tray" role="list" aria-label={t('settings.pet.exchange.tray')}>
          {Array.from({ length: EXCHANGE_COUNT }, (_, index) => {
            const id = tray[index]
            return id
              ? (
                <PetItemButton key={index} item={id} role="listitem" className="pet-settings-tray-slot" data-filled="true" data-rarity={itemOf(id).rarity} style={rarityStyle(id)}
                  aria-label={t('settings.pet.exchange.remove', { name: nameOf(id) })} onClick={() => onTray(tray.filter((_, at) => at !== index))}>
                  <DecorationSwatch id={id} size={32} label={nameOf(id)} />
                </PetItemButton>
              )
              : <span key={index} role="listitem" className="pet-settings-tray-slot" aria-label={t('settings.pet.exchange.empty')} />
          })}
        </div>
        <div className="pet-settings-exchange-actions">
          <span className="pet-settings-tray-tools" data-shown={tray.length > 0}>
            <IconButton icon={<Eraser size={15} aria-hidden="true" />} label={t('settings.pet.exchange.clear')} tooltipLabel={t('settings.pet.exchange.clear')}
              onClick={() => onTray([])} />
            <IconButton icon={<WandSparkles size={15} aria-hidden="true" />} label={t('settings.pet.exchange.fill')} tooltipLabel={t('settings.pet.exchange.fill')}
              disabled={filled.length === tray.length} onClick={() => onTray(filled)} />
          </span>
          <Button size="sm" variant="primary" disabled={!trayValid(bag, outfit, tray)} onClick={trade}
            aria-label={t('settings.pet.exchange.actionLabel', { rarity: rarityLabel(exchangeTarget(rarity)) })}>
            {t('settings.pet.exchange.action')}
          </Button>
        </div>
      </div>
    </SettingsGroup>
  )
}

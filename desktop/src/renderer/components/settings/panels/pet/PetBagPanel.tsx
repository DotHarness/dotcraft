import { useState, type CSSProperties, type JSX } from 'react'
import { Check } from 'lucide-react'
import { DecorationSwatch } from '@dotcraft/avatar/react'
import { itemOf, rarityMeta, slots, type ItemId, type Slot } from '@dotcraft/avatar'
import type { MessageKey } from '../../../../../shared/locales'
import type { PetSettings } from '../../../../../shared/pet'
import { useT } from '../../../../contexts/LocaleContext'
import { addToTray, bagEntries, isCovered, isWorn } from '../../../../pet/petModel'
import { ActionTooltip } from '../../../ui/ActionTooltip'
import { Button } from '../../../ui/Button'
import { ContextMenu, type ContextMenuPosition } from '../../../ui/ContextMenu'
import { PET_FILTER_ICONS } from './petItemIcons'
import { PetItemButton } from './PetItemCard'

interface PetBagPanelProps {
  settings: PetSettings
  tray: readonly ItemId[]
  onToggle: (id: ItemId) => void
  onTryOn: (id: ItemId | null) => void
  onAddToTray: (id: ItemId) => void
}

type BagFilter = Slot | 'all' | 'wearing'
const FILTERS: BagFilter[] = ['all', 'wearing', ...slots]
const COLUMNS = 5
const ROWS = 2
const FILTER_KEYS: Record<BagFilter, MessageKey> = {
  all: 'settings.pet.bag.all', wearing: 'settings.pet.bag.wearing',
  head: 'settings.pet.slot.head', face: 'settings.pet.slot.face', hand: 'settings.pet.slot.hand', back: 'settings.pet.slot.back', skin: 'settings.pet.slot.skin'
}

export function PetBagPanel({ settings, tray, onToggle, onTryOn, onAddToTray }: PetBagPanelProps): JSX.Element {
  const t = useT()
  const [filter, setFilter] = useState<BagFilter>('all')
  const [menu, setMenu] = useState<{ id: ItemId; position: ContextMenuPosition } | null>(null)
  const { bag, outfit } = settings
  const entries = bagEntries(bag).filter((entry) => filter === 'all' || (filter === 'wearing' ? isWorn(outfit, entry.id) : itemOf(entry.id).slot === filter))
  const slots = Math.max(ROWS * COLUMNS, Math.ceil(entries.length / COLUMNS) * COLUMNS)
  const canAdd = (id: ItemId): boolean => {
    const next = addToTray(bag, outfit, tray, id)
    return next.length !== tray.length || next.some((entry, index) => entry !== tray[index])
  }
  return (
    <div className="pet-settings-bag">
      <div className="pet-settings-filters" role="group" aria-label={t('settings.pet.bag.filter')}>
        {FILTERS.map((option) => {
          const Icon = PET_FILTER_ICONS[option]
          const optionLabel = t(FILTER_KEYS[option])
          return (
            <ActionTooltip key={option} label={optionLabel} placement="top">
              <Button
                size="iconSm"
                variant={filter === option ? 'secondary' : 'ghost'}
                aria-label={optionLabel}
                aria-pressed={filter === option}
                onClick={() => setFilter(option)}
              >
                <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
              </Button>
            </ActionTooltip>
          )
        })}
      </div>
      <div className="pet-settings-bag-scroll dc-scrollbar-stable">
        <div className="pet-settings-tiles" style={{ '--pet-columns': COLUMNS } as CSSProperties} onMouseLeave={() => onTryOn(null)}>
          {entries.map((entry) => {
            const worn = isWorn(outfit, entry.id)
            const rarity = itemOf(entry.id).rarity
            const traded = tray.filter((id) => id === entry.id).length
            const left = entry.count - traded
            const name = t(`pet.item.${entry.id}.name` as MessageKey)
            const rarityLabel = t(`settings.pet.rarity.${rarity}` as MessageKey)
            const covered = isCovered(outfit, entry.id)
            const coveredBy = covered ? t('settings.pet.bag.coveredBy', { skin: t(`pet.item.${outfit.skin}.name` as MessageKey) }) : undefined
            const label = [name, rarityLabel, left > 1 ? t('settings.pet.bag.copies', { count: left }) : '', worn ? t('settings.pet.bag.wearing') : '', coveredBy]
              .filter(Boolean).join(', ')
            return (
              <PetItemButton key={entry.id} item={entry.id} coveredBy={coveredBy} className="pet-settings-tile" data-worn={worn && !covered} data-covered={covered || undefined}
                data-rarity={rarity} aria-pressed={worn} aria-disabled={covered || undefined}
                data-traded={left === 0 || undefined} aria-haspopup="menu"
                style={{ '--pet-rarity': rarityMeta[rarity].color } as CSSProperties} aria-label={label}
                onMouseEnter={() => onTryOn(entry.id)} onFocus={() => onTryOn(entry.id)} onBlur={() => onTryOn(null)}
                onClick={() => { if (!covered) onToggle(entry.id) }}
                onContextMenu={(event) => { event.preventDefault(); setMenu({ id: entry.id, position: { x: event.clientX, y: event.clientY } }) }}>
                {(entry.count > 1 || traded > 0) && <span className="pet-settings-count">×{left}</span>}
                <span className="pet-settings-tile-art">
                  <DecorationSwatch id={entry.id} size={44} label={name} />
                  {worn && <span className="pet-settings-tile-worn"><Check size={10} strokeWidth={3} aria-hidden="true" /></span>}
                </span>
                <span className="pet-settings-tile-name">{name}</span>
              </PetItemButton>
            )
          })}
          {Array.from({ length: slots - entries.length }, (_, index) => <span key={index} className="pet-settings-slot" aria-hidden="true" />)}
        </div>
      </div>
      {menu && (
        <ContextMenu
          position={menu.position}
          onClose={() => setMenu(null)}
          items={[
            { label: t(isWorn(outfit, menu.id) ? 'settings.pet.bag.takeOff' : 'settings.pet.bag.wear'), disabled: isCovered(outfit, menu.id) && !isWorn(outfit, menu.id), onClick: () => onToggle(menu.id) },
            { label: t('settings.pet.bag.addToExchange'), disabled: !canAdd(menu.id), onClick: () => onAddToTray(menu.id) }
          ]}
        />
      )}
    </div>
  )
}

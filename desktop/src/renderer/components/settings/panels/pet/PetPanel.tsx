import { useEffect, useMemo, useState, type JSX } from 'react'
import { itemOf, type Appearance, type ItemId } from '@dotcraft/avatar'
import { useT } from '../../../../contexts/LocaleContext'
import { addToTray, appearanceOf, fitTray, isWorn, wearItem } from '../../../../pet/petModel'
import { useGiftStore } from '../../../../pet/giftStore'
import { usePetStore } from '../../../../pet/petStore'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { SettingsPanelShell } from '../../SettingsPanelShell'
import { PetExchangeGroup } from './PetExchangeGroup'
import { PetLookGroup } from './PetLookGroup'
import { usePetPose } from './usePetPose'

export function PetPanel(): JSX.Element {
  const t = useT()
  const settings = usePetStore((state) => state.settings)
  const appearance = usePetStore((state) => state.appearance)
  const setVisible = usePetStore((state) => state.setVisible)
  const setCustomization = usePetStore((state) => state.setCustomization)
  const setAutoCollect = usePetStore((state) => state.setAutoCollect)
  const clearWaitingGifts = useGiftStore((state) => state.clearWaiting)
  const setPalette = usePetStore((state) => state.setPalette)
  const wear = usePetStore((state) => state.wear)
  const takeOff = usePetStore((state) => state.takeOff)
  const [tryOn, setTryOn] = useState<ItemId | null>(null)
  const [tryColour, setTryColour] = useState<number | null>(null)
  const [tray, setTray] = useState<ItemId[]>([])
  const pose = usePetPose()
  const { bag, outfit, visible, customization, autoCollect } = settings
  const shown = useMemo<Appearance>(() => {
    const look = tryOn ? appearanceOf(wearItem(settings, tryOn)) : appearance
    return tryColour === null ? look : { ...look, palette: tryColour }
  }, [appearance, settings, tryColour, tryOn])
  // Wearing an item's last spare, or a trade, leaves the tray holding copies the bag no longer spares.
  useEffect(() => {
    setTray((current) => {
      const fitted = fitTray(bag, outfit, current)
      return fitted.length === current.length ? current : fitted
    })
  }, [bag, outfit])
  const changeAutoCollect = (on: boolean): void => {
    setAutoCollect(on)
    if (on) clearWaitingGifts()
  }
  const toggle = (id: ItemId): void => {
    if (isWorn(outfit, id)) takeOff(itemOf(id).slot)
    else wear(id)
    setTryOn(null)
  }
  return (
    <SettingsPanelShell title={t('settings.tab.pet')} description={t('settings.pet.description')}>
      <SettingsGroup>
        <SettingsRow
          label={t('settings.pet.show.label')}
          description={t('settings.pet.show.description')}
          control={<PillSwitch checked={visible} aria-label={t('settings.pet.show.label')} onChange={setVisible} />}
        />
        {visible && (
          <SettingsRow
            label={t('settings.pet.customization.label')}
            description={t('settings.pet.customization.description')}
            control={<PillSwitch checked={customization} aria-label={t('settings.pet.customization.label')} onChange={setCustomization} />}
          />
        )}
        {visible && customization && (
          <SettingsRow
            label={t('settings.pet.autoCollect.label')}
            description={t('settings.pet.autoCollect.description')}
            control={<PillSwitch checked={autoCollect} aria-label={t('settings.pet.autoCollect.label')} onChange={changeAutoCollect} />}
          />
        )}
      </SettingsGroup>
      {visible && customization && <>
        <PetLookGroup appearance={shown} settings={settings} tray={tray} pose={pose} preview={tryColour} onPreview={setTryColour}
          onPalette={(palette) => { setPalette(palette); setTryColour(null) }} onToggle={toggle} onTryOn={setTryOn}
          onAddToTray={(id) => setTray((current) => addToTray(bag, outfit, current, id))} />
        <PetExchangeGroup settings={settings} tray={tray} onTray={setTray} />
      </>}
    </SettingsPanelShell>
  )
}

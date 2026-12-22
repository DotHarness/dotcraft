import { useEffect, useId, useRef, useState, type CSSProperties, type JSX } from 'react'
import { X } from 'lucide-react'
import { itemOf, rarityMeta, type Rarity } from '@dotcraft/avatar'
import { DecorationSwatch } from '@dotcraft/avatar/react'
import { daySlotOf, localDateKey, resolveDailyCheckInStatus } from '../../../shared/dailyCheckIn'
import type { MessageKey } from '../../../shared/locales'
import { useLocale, useT } from '../../contexts/LocaleContext'
import type { DailyGiftRoll } from '../../pet/dailyCheckInModel'
import { useDailyCheckInStore } from '../../pet/dailyCheckInStore'
import { usePetStore } from '../../pet/petStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useTransientOverlayStore } from '../../stores/transientOverlayStore'
import { useUIStore } from '../../stores/uiStore'
import { prefersReducedMotion } from '../../utils/appearance'
import { useDocumentThemeMode } from '../../utils/theme'
import fieldDark from '../../assets/featureGuides/field-dark.webp'
import fieldLight from '../../assets/featureGuides/field-light.webp'
import guideStyles from '../featureGuides/FeatureGuide.module.css'
import { useEscape } from '../featureGuides/FeatureGuide'
import { Button } from '../ui/Button'
import { ModalDialog } from '../ui/ModalDialog'
import styles from './DailyCheckInDialog.module.css'

export const DAILY_CHECK_IN_OPEN_ANIMATION_MS = 760

export type DailyCheckInPhase = 'unopened' | 'opening' | 'revealed' | 'claimed'

function GiftBox({ size }: { size: number }): JSX.Element {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden className={styles.gift}>
      <defs>
        <linearGradient id={`${id}-paper`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={styles.stopPaperHi} />
          <stop offset="1" className={styles.stopPaperLo} />
        </linearGradient>
        <linearGradient id={`${id}-lid`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={styles.stopPaperTop} />
          <stop offset="1" className={styles.stopPaperHi} />
        </linearGradient>
        <linearGradient id={`${id}-ribbon`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" className={styles.stopRibbonHi} />
          <stop offset="0.55" className={styles.stopRibbon} />
          <stop offset="1" className={styles.stopRibbonLo} />
        </linearGradient>
      </defs>
      <g>
        <rect x="20" y="62" width="80" height="48" rx="9" fill={`url(#${id}-paper)`} className={styles.paper} />
        <rect x="21" y="64" width="78" height="5" className={styles.lidShade} />
        <rect x="53" y="62" width="14" height="48" fill={`url(#${id}-ribbon)`} />
      </g>
      <g className={styles.giftLid}>
        <path d="M60 42C51 26 33 20 31 31c-1.4 7.6 12 12 29 11Z" fill={`url(#${id}-ribbon)`} />
        <path d="M60 42c9-16 27-22 29-11 1.4 7.6-12 12-29 11Z" fill={`url(#${id}-ribbon)`} />
        <path d="M60 41c-6-9-15-12-19-9.5 4 3 10 6.5 19 9.5Z" className={styles.bowInner} />
        <path d="M60 41c6-9 15-12 19-9.5-4 3-10 6.5-19 9.5Z" className={styles.bowInner} />
        <rect x="14" y="42" width="92" height="22" rx="7" fill={`url(#${id}-lid)`} className={styles.paper} />
        <rect x="19" y="43.6" width="82" height="1.5" rx="0.75" className={styles.lidGloss} />
        <rect x="53" y="42" width="14" height="22" fill={`url(#${id}-ribbon)`} />
        <rect x="54" y="36" width="12" height="9" rx="3.5" fill={`url(#${id}-ribbon)`} />
      </g>
    </svg>
  )
}

export interface DailyCheckInCardProps {
  titleId: string
  day: number
  phase: DailyCheckInPhase
  roll: DailyGiftRoll | null
  onOpen: () => void
  onWear: () => void
  onKeep: () => void
  onDone: () => void
  onOpenBag: () => void
  onClose: () => void
}

export function DailyCheckInCard({
  titleId,
  day,
  phase,
  roll,
  onOpen,
  onWear,
  onKeep,
  onDone,
  onOpenBag,
  onClose
}: DailyCheckInCardProps): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const theme = useDocumentThemeMode()
  const today = daySlotOf(day)

  const hasItem = (phase === 'revealed' || phase === 'claimed') && roll !== null
  const showRays = phase === 'revealed' && roll !== null && (roll.upgraded || roll.rarity === 'epic' || roll.rarity === 'legendary')
  const heroRarity: Rarity = hasItem && roll ? roll.rarity : today.floorRarity

  const itemName = roll ? t(`pet.item.${roll.itemId}.name` as MessageKey) : ''
  const itemDef = roll ? itemOf(roll.itemId) : null
  const rawSlot = itemDef ? t(`settings.pet.slot.${itemDef.slot}` as MessageKey) : ''
  const slotText = locale === 'en' || locale === 'es' || locale === 'fr' ? rawSlot.toLowerCase() : rawSlot
  const rarityText = roll ? t(`settings.pet.rarity.${roll.rarity}` as MessageKey) : ''

  let title: string
  let body: string
  if (phase === 'unopened' || phase === 'opening') {
    title = t('pet.dailyCheckIn.title')
    if (today.tier === 'milestone-legendary') {
      body = t('pet.dailyCheckIn.streakLegendary', { count: day })
    } else if (today.tier === 'milestone-epic') {
      body = t('pet.dailyCheckIn.streakEpic', { count: day })
    } else {
      body = t(day === 1 ? 'pet.dailyCheckIn.streak.one' : 'pet.dailyCheckIn.streak.other', { count: day })
    }
  } else if (phase === 'revealed' && roll) {
    title = itemName
    body = t(roll.isNew ? 'pet.dailyCheckIn.revealedNew' : 'pet.dailyCheckIn.revealedDuplicate', {
      rarity: rarityText,
      slot: slotText
    })
  } else {
    title = t('pet.dailyCheckIn.claimedTitle')
    body = t(day === 1 ? 'pet.dailyCheckIn.streak.one' : 'pet.dailyCheckIn.streak.other', { count: day })
  }

  return (
    <>
      <div
        className={styles.sky}
        data-phase={phase}
        style={{ backgroundImage: `url(${theme === 'dark' ? fieldDark : fieldLight})` }}
      >
        <button
          type="button"
          className={`${guideStyles.close} ${styles.close}`}
          aria-label={t('featureGuides.close')}
          onClick={onClose}
        >
          <X size={16} aria-hidden />
        </button>

        <div className={styles.hero} style={{ '--checkin-rarity': rarityMeta[heroRarity].color } as CSSProperties}>
          <span className={styles.glow} data-strong={hasItem} aria-hidden />
          {showRays && <span className={styles.rays} aria-hidden />}
          {hasItem && roll ? (
            <span className={styles.item} data-settled={phase === 'claimed'}>
              <DecorationSwatch id={roll.itemId} size={72} label={itemName} />
            </span>
          ) : (
            <button
              type="button"
              className={styles.giftButton}
              data-opening={phase === 'opening'}
              aria-label={t('pet.gift.open')}
              tabIndex={-1}
              onClick={onOpen}
            >
              <GiftBox size={120} />
              {phase === 'opening' && (
                <>
                  <span className={styles.flash} aria-hidden />
                  <span className={styles.sparks} aria-hidden>
                    <i /><i /><i /><i /><i /><i /><i /><i />
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <div className={styles.content}>
        <h2 id={titleId} className={styles.title} key={`t-${phase === 'opening' ? 'unopened' : phase}`}>{title}</h2>
        <p className={styles.text} key={`b-${phase === 'opening' ? 'unopened' : phase}`}>{body}</p>

        <div className={styles.actions}>
          {phase === 'unopened' || phase === 'opening' ? (
            <>
              <Button
                variant="primary"
                size="prominent"
                loading={phase === 'opening'}
                disabled={phase === 'opening'}
                onClick={onOpen}
              >
                {t('pet.gift.open')}
              </Button>
              <button type="button" className={styles.link} disabled={phase === 'opening'} onClick={onClose}>
                {t('pet.dailyCheckIn.later')}
              </button>
            </>
          ) : phase === 'revealed' ? (
            <>
              <Button variant="primary" size="prominent" onClick={onWear}>
                {t('pet.find.wear')}
              </Button>
              <button type="button" className={styles.link} onClick={onKeep}>
                {t('pet.gift.keep')}
              </button>
            </>
          ) : (
            <>
              <Button variant="primary" size="prominent" onClick={onDone}>
                {t('pet.dailyCheckIn.done')}
              </Button>
              <button type="button" className={styles.link} onClick={onOpenBag}>
                {t('pet.dailyCheckIn.openBag')}
              </button>
            </>
          )}
        </div>
      </div>
    </>
  )
}

export const dailyCheckInDialogClassName = styles.dialog

export function DailyCheckInDialog(): JSX.Element | null {
  const [todayKey, setTodayKey] = useState(() => localDateKey())
  const hydrated = usePetStore((state) => state.hydrated)
  const petSettings = usePetStore((state) => state.settings)
  const claimDailyCheckIn = usePetStore((state) => state.claimDailyCheckIn)
  const wear = usePetStore((state) => state.wear)

  const open = useDailyCheckInStore((state) => state.open)
  const lastRoll = useDailyCheckInStore((state) => state.lastRoll)
  const requestAutoOpen = useDailyCheckInStore((state) => state.requestAutoOpen)
  const closeDialog = useDailyCheckInStore((state) => state.closeDialog)
  const setLastRoll = useDailyCheckInStore((state) => state.setLastRoll)

  const featureGuideActive = useFeatureGuideStore((state) => state.active)
  const featureGuidesReady = useFeatureGuideStore((state) => state.settings !== null)
  const idle = useConversationStore((state) => state.turnStatus === 'idle')
  const settingsOpen = useUIStore((state) => state.settingsOpen)
  const overlayOpen = useTransientOverlayStore((state) => state.topDepth > 0)

  const status = resolveDailyCheckInStatus(petSettings.checkIn, todayKey)
  const [phase, setPhase] = useState<DailyCheckInPhase>('unopened')
  const timerRef = useRef<number | null>(null)
  const titleId = useId()

  useEffect(() => {
    const syncDate = (): void => {
      const next = localDateKey()
      setTodayKey((prev) => (prev === next ? prev : next))
    }
    window.addEventListener('focus', syncDate)
    document.addEventListener('visibilitychange', syncDate)
    return () => {
      window.removeEventListener('focus', syncDate)
      document.removeEventListener('visibilitychange', syncDate)
    }
  }, [])

  const eligible =
    hydrated &&
    petSettings.visible &&
    petSettings.customization &&
    !status.claimedToday &&
    featureGuidesReady &&
    featureGuideActive === null &&
    idle &&
    !settingsOpen &&
    !overlayOpen

  useEffect(() => {
    if (!eligible) return
    const sync = (): void => {
      // A guide can take the slot in the same commit that made the check-in eligible.
      if (useFeatureGuideStore.getState().active !== null) return
      if (document.visibilityState === 'visible') requestAutoOpen(todayKey)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [eligible, todayKey, requestAutoOpen])

  useEffect(() => {
    if (!open) return
    if (status.claimedToday) {
      if (phase !== 'opening' && phase !== 'revealed') {
        setPhase('claimed')
        if (!lastRoll && status.todayItem) {
          setLastRoll({
            itemId: status.todayItem,
            rarity: itemOf(status.todayItem).rarity,
            floorRarity: status.floorRarity,
            isNew: false,
            upgraded: false
          })
        }
      }
    } else if (phase !== 'opening' && phase !== 'revealed') {
      setPhase('unopened')
      setLastRoll(null)
    }
  }, [open, status.claimedToday, status.todayItem, status.floorRarity])

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  const dismiss = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const defer = phase === 'unopened'
    closeDialog(todayKey, defer)
    if (!defer) setPhase('claimed')
  }

  if (!open) return null

  const handleOpen = (): void => {
    if (phase === 'opening') return
    const roll = claimDailyCheckIn(todayKey)
    if (!roll) return
    setLastRoll(roll)
    if (prefersReducedMotion()) {
      setPhase('revealed')
      return
    }
    setPhase('opening')
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setPhase('revealed')
    }, DAILY_CHECK_IN_OPEN_ANIMATION_MS)
  }

  const handleWear = (): void => {
    if (lastRoll) wear(lastRoll.itemId)
    closeDialog(todayKey, false)
    setPhase('claimed')
  }

  const handleKeep = (): void => {
    closeDialog(todayKey, false)
    setPhase('claimed')
  }

  const handleOpenBag = (): void => {
    closeDialog(todayKey, false)
    useUIStore.getState().openSettings('pet')
  }

  return (
    <DailyCheckInModalFrame
      titleId={titleId}
      day={status.day}
      phase={phase}
      roll={lastRoll}
      onOpen={handleOpen}
      onWear={handleWear}
      onKeep={handleKeep}
      onDone={handleKeep}
      onOpenBag={handleOpenBag}
      onClose={dismiss}
    />
  )
}

function DailyCheckInModalFrame(props: DailyCheckInCardProps): JSX.Element {
  useEscape(props.onClose)
  return (
    <ModalDialog
      titleId={props.titleId}
      width={400}
      onDismiss={props.onClose}
      className={styles.dialog}
      bodyClassName={styles.modalBody}
    >
      <DailyCheckInCard {...props} />
    </ModalDialog>
  )
}

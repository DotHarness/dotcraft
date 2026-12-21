import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { DecorationSwatch } from '@dotcraft/avatar/react'
import { itemOf, rarityMeta, type ItemId, type Rarity } from '@dotcraft/avatar'
import { useT } from '../../../contexts/LocaleContext'
import type { MessageKey } from '../../../../shared/locales'
import { localDateKey, resolveDailyCheckInStatus } from '../../../../shared/dailyCheckIn'
import { useDailyCheckInStore } from '../../../pet/dailyCheckInStore'
import { registerGiftStage, useGiftStore } from '../../../pet/giftStore'
import { usePetStore } from '../../../pet/petStore'
import { prefersReducedMotion } from '../../../utils/appearance'
import { Button } from '../../ui/Button'
import styles from './ComposerGiftStack.module.css'

const SHOWN = 3
const ARRIVE_DURATION_MS: Record<Rarity, number> = {
  common: 920,
  uncommon: 960,
  rare: 1040,
  epic: 1140,
  legendary: 1280
}
const ARRIVE_FALLBACK_PAD_MS = 240
const SLIDE_DURATION_MS = 280
const settled = new Set<number>()

function rarityStyle(id: ItemId): CSSProperties {
  return { '--gift-rarity': rarityMeta[itemOf(id).rarity].color } as CSSProperties
}

function GiftBox() {
  return (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden className={styles.box}>
      <g className={styles.lid}>
        <path d="M10 6.2C8.6 3.4 5.4 2.6 5.2 4.6 5.1 6 7.6 6.4 10 6.2Z" className={styles.bow} />
        <path d="M10 6.2c1.4-2.8 4.6-3.6 4.8-1.6.1 1.4-2.4 1.8-4.8 1.6Z" className={styles.bow} />
        <rect x="2" y="6" width="16" height="4.2" rx="1.2" className={styles.lidFill} />
        <rect x="8.6" y="6" width="2.8" height="4.2" className={styles.ribbon} />
      </g>
      <rect x="3" y="10.2" width="14" height="8.6" rx="1.6" className={styles.body} />
      <rect x="8.6" y="10.2" width="2.8" height="8.6" className={styles.ribbon} />
    </svg>
  )
}

function GiftReveal({ id, onKeep, onWear }: { id: ItemId; onKeep: () => void; onWear: () => void }) {
  const t = useT()
  const name = t(`pet.item.${id}.name` as MessageKey)
  const rarity = itemOf(id).rarity
  return (
    <div role="status" className={styles.reveal} style={rarityStyle(id)}>
      <div className={styles.revealRow}>
        <span className={styles.art} data-rarity={rarity}>
          <span className={styles.artBurst} aria-hidden />
          <span className={styles.artItem}><DecorationSwatch id={id} size={34} label={name} /></span>
        </span>
        <span className={styles.copy}>
          <span className={styles.title}>{t('pet.find.title', { item: name })}</span>
          <span className={styles.rarity}>{t(`settings.pet.rarity.${rarity}` as MessageKey)}</span>
        </span>
      </div>
      <div className={styles.actions}>
        <Button size="sm" variant="secondary" onClick={onKeep}>{t('pet.gift.keep')}</Button>
        <Button size="sm" variant="primary" onClick={onWear}>{t('pet.find.wear')}</Button>
      </div>
    </div>
  )
}

export function ComposerGiftStack() {
  const t = useT()
  const gifts = useGiftStore((state) => state.gifts)
  const opened = useGiftStore((state) => state.opened)
  const open = useGiftStore((state) => state.open)
  const dismiss = useGiftStore((state) => state.dismiss)
  const wear = usePetStore((state) => state.wear)
  const petHydrated = usePetStore((state) => state.hydrated)
  const petSettings = usePetStore((state) => state.settings)
  const dailyOpen = useDailyCheckInStore((state) => state.open)
  const dailyDismissedDate = useDailyCheckInStore((state) => state.dismissedDate)
  const openDailyDialog = useDailyCheckInStore((state) => state.openDialog)
  const [, bumpSettled] = useState(0)

  const todayKey = localDateKey()
  const dailyStatus = resolveDailyCheckInStatus(petSettings.checkIn, todayKey)
  const showWaitingDailyGift =
    petHydrated &&
    petSettings.visible &&
    petSettings.customization &&
    !dailyStatus.claimedToday &&
    !dailyOpen &&
    dailyDismissedDate === todayKey

  const stackRef = useRef<HTMLDivElement>(null)
  const slotRefs = useRef(new Map<number, HTMLButtonElement>())
  const prevRightDistRef = useRef(new Map<number, number>())
  const timersRef = useRef(new Map<number, number>())
  const shownKeysRef = useRef<number[]>([])
  const mountedPastFrameRef = useRef(false)

  const shown = gifts.slice(-SHOWN)
  const more = gifts.length - shown.length
  const shownKeySignature = shown.map((gift) => gift.key).join(',')
  shownKeysRef.current = shown.map((gift) => gift.key)

  const markSettled = useCallback((key: number) => {
    const timer = timersRef.current.get(key)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersRef.current.delete(key)
    }
    if (settled.has(key)) return
    settled.add(key)
    bumpSettled((value) => value + 1)
  }, [])

  useEffect(() => registerGiftStage(), [])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      mountedPastFrameRef.current = true
    })
    return () => {
      window.cancelAnimationFrame(frame)
      for (const timer of timersRef.current.values()) window.clearTimeout(timer)
      timersRef.current.clear()
      if (mountedPastFrameRef.current) {
        for (const key of shownKeysRef.current) settled.add(key)
      }
      mountedPastFrameRef.current = false
    }
  }, [])

  useEffect(() => {
    const visible = gifts.slice(-SHOWN)
    const visibleKeys = new Set(visible.map((gift) => gift.key))
    for (const gift of gifts) {
      if (!visibleKeys.has(gift.key)) settled.add(gift.key)
    }
    for (const gift of visible) {
      if (settled.has(gift.key) || timersRef.current.has(gift.key)) continue
      const rarity = itemOf(gift.id).rarity
      const delay = prefersReducedMotion() ? 0 : ARRIVE_DURATION_MS[rarity] + ARRIVE_FALLBACK_PAD_MS
      const timer = window.setTimeout(() => markSettled(gift.key), delay)
      timersRef.current.set(gift.key, timer)
    }
  }, [gifts, markSettled])

  useLayoutEffect(() => {
    const stack = stackRef.current
    if (!stack) return
    const stackWidth = stack.offsetWidth
    const nextRightDist = new Map<number, number>()
    const reduced = prefersReducedMotion()

    for (const gift of shown) {
      const el = slotRefs.current.get(gift.key)
      if (!el) continue
      const distFromRight = stackWidth - (el.offsetLeft + el.offsetWidth)
      nextRightDist.set(gift.key, distFromRight)
      const previous = prevRightDistRef.current.get(gift.key)
      if (!reduced && previous !== undefined) {
        const dx = distFromRight - previous
        if (Math.abs(dx) >= 1) {
          el.animate?.(
            [{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }],
            { duration: SLIDE_DURATION_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          )
        }
      }
    }
    prevRightDistRef.current = nextRightDist
  }, [shownKeySignature])

  return (
    <div ref={stackRef} className={styles.stack}>
      {showWaitingDailyGift && (
        <button
          type="button"
          className={styles.gift}
          data-rarity={dailyStatus.floorRarity}
          style={{ '--gift-rarity': rarityMeta[dailyStatus.floorRarity].color } as CSSProperties}
          aria-label={t('pet.dailyCheckIn.waitingGift')}
          title={t('pet.dailyCheckIn.waitingGift')}
          onClick={openDailyDialog}
        >
          <span className={styles.flight}>
            <GiftBox />
          </span>
        </button>
      )}
      {shown.map((gift, index) => {
        const rarity = itemOf(gift.id).rarity
        const arriving = !settled.has(gift.key)
        const highRarity = rarity === 'epic' || rarity === 'legendary'
        return (
          <button
            key={gift.key}
            ref={(el) => {
              if (el) slotRefs.current.set(gift.key, el)
              else slotRefs.current.delete(gift.key)
            }}
            type="button"
            className={styles.gift}
            data-rarity={rarity}
            data-arriving={arriving ? 'true' : undefined}
            data-collecting={gift.collecting ? 'true' : undefined}
            style={rarityStyle(gift.id)}
            aria-label={t('pet.gift.open')}
            onClick={() => open(gift.key)}
          >
            <span
              className={styles.flight}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget && arriving) markSettled(gift.key)
              }}
            >
              {arriving && <span className={styles.glint} aria-hidden />}
              {arriving && highRarity && <span className={styles.apexHalo} aria-hidden />}
              <GiftBox />
            </span>
            {arriving && (
              <>
                <span className={styles.dropRing} aria-hidden />
                <span className={styles.dropSparks} aria-hidden>
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </>
            )}
            {index === 0 && more > 0 && <span className={styles.more}>+{more}</span>}
          </button>
        )
      })}
      {opened && (
        <GiftReveal
          key={opened.key}
          id={opened.id}
          onKeep={dismiss}
          onWear={() => {
            wear(opened.id)
            dismiss()
          }}
        />
      )}
    </div>
  )
}

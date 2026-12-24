import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { DecorationSwatch } from '@dotcraft/avatar/react'
import { itemOf, rarityMeta, type ItemId, type Rarity } from '@dotcraft/avatar'
import { useT } from '../../../contexts/LocaleContext'
import type { MessageKey } from '../../../../shared/locales'
import { resolveDailyCheckInStatus } from '../../../../shared/dailyCheckIn'
import { useDailyCheckInStore } from '../../../pet/dailyCheckInStore'
import { cancelDailyCollect, registerGiftStage, useGiftStore } from '../../../pet/giftStore'
import { isCovered } from '../../../pet/petModel'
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

function rarityColorStyle(rarity: Rarity): CSSProperties {
  return { '--gift-rarity': rarityMeta[rarity].color } as CSSProperties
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

function GiftReveal({ id, onKeep, onWear }: { id: ItemId; onKeep: () => void; onWear?: () => void }) {
  const t = useT()
  const name = t(`pet.item.${id}.name` as MessageKey)
  const rarity = itemOf(id).rarity
  return (
    <div role="status" className={styles.reveal} style={rarityColorStyle(rarity)}>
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
        {onWear && <Button size="sm" variant="primary" onClick={onWear}>{t('pet.find.wear')}</Button>}
      </div>
    </div>
  )
}

interface GiftSlotProps {
  giftKey: number
  rarity: Rarity
  arriving: boolean
  collecting?: boolean
  label: string
  title?: string
  more?: number
  registerSlot: (key: number, el: HTMLButtonElement | null) => void
  onSettled: (key: number) => void
  onClick: () => void
}

function GiftSlot({
  giftKey,
  rarity,
  arriving,
  collecting,
  label,
  title,
  more = 0,
  registerSlot,
  onSettled,
  onClick
}: GiftSlotProps) {
  const highRarity = rarity === 'epic' || rarity === 'legendary'
  return (
    <button
      ref={(el) => registerSlot(giftKey, el)}
      type="button"
      className={styles.gift}
      data-rarity={rarity}
      data-arriving={arriving ? 'true' : undefined}
      data-collecting={collecting ? 'true' : undefined}
      style={rarityColorStyle(rarity)}
      aria-label={label}
      title={title}
      onClick={onClick}
    >
      <span
        className={styles.flight}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && arriving) onSettled(giftKey)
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
      {more > 0 && <span className={styles.more}>+{more}</span>}
    </button>
  )
}

export function ComposerGiftStack() {
  const t = useT()
  const gifts = useGiftStore((state) => state.gifts)
  const dailyGift = useGiftStore((state) => state.dailyGift)
  const opened = useGiftStore((state) => state.opened)
  const open = useGiftStore((state) => state.open)
  const dismiss = useGiftStore((state) => state.dismiss)
  const wear = usePetStore((state) => state.wear)
  const petHydrated = usePetStore((state) => state.hydrated)
  const petSettings = usePetStore((state) => state.settings)
  const dailyOpen = useDailyCheckInStore((state) => state.open)
  const openDailyDialog = useDailyCheckInStore((state) => state.openDialog)
  const [, bumpSettled] = useState(0)

  const showDailyGift =
    petHydrated &&
    petSettings.visible &&
    petSettings.customization &&
    dailyGift !== null &&
    !resolveDailyCheckInStatus(petSettings.checkIn, dailyGift.date).claimedToday &&
    !dailyOpen

  const stackRef = useRef<HTMLDivElement>(null)
  const slotRefs = useRef(new Map<number, HTMLButtonElement>())
  const prevRightDistRef = useRef(new Map<number, number>())
  const timersRef = useRef(new Map<number, number>())
  const shownKeysRef = useRef<number[]>([])
  const mountedPastFrameRef = useRef(false)

  const shown = gifts.slice(-SHOWN)
  const more = gifts.length - shown.length
  const renderedKeys = showDailyGift && dailyGift
    ? [dailyGift.key, ...shown.map((gift) => gift.key)]
    : shown.map((gift) => gift.key)
  const shownKeySignature = renderedKeys.join(',')
  shownKeysRef.current = renderedKeys

  const registerSlot = useCallback((key: number, el: HTMLButtonElement | null) => {
    if (el) slotRefs.current.set(key, el)
    else slotRefs.current.delete(key)
  }, [])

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
    const pending: Array<{ key: number; rarity: Rarity }> = visible.map((gift) => ({
      key: gift.key,
      rarity: itemOf(gift.id).rarity
    }))
    if (showDailyGift && dailyGift) {
      pending.push({ key: dailyGift.key, rarity: dailyGift.rarity })
    }
    for (const entry of pending) {
      if (settled.has(entry.key) || timersRef.current.has(entry.key)) continue
      const delay = prefersReducedMotion() ? 0 : ARRIVE_DURATION_MS[entry.rarity] + ARRIVE_FALLBACK_PAD_MS
      const timer = window.setTimeout(() => markSettled(entry.key), delay)
      timersRef.current.set(entry.key, timer)
    }
  }, [gifts, showDailyGift, dailyGift, markSettled])

  useLayoutEffect(() => {
    const stack = stackRef.current
    if (!stack) return
    const stackWidth = stack.offsetWidth
    const nextRightDist = new Map<number, number>()
    const reduced = prefersReducedMotion()

    for (const key of renderedKeys) {
      const el = slotRefs.current.get(key)
      if (!el) continue
      const distFromRight = stackWidth - (el.offsetLeft + el.offsetWidth)
      nextRightDist.set(key, distFromRight)
      const previous = prevRightDistRef.current.get(key)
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
      {showDailyGift && dailyGift && (
        <GiftSlot
          key={dailyGift.key}
          giftKey={dailyGift.key}
          rarity={dailyGift.rarity}
          arriving={!settled.has(dailyGift.key)}
          collecting={dailyGift.collecting}
          label={t('pet.dailyCheckIn.waitingGift')}
          title={t('pet.dailyCheckIn.waitingGift')}
          registerSlot={registerSlot}
          onSettled={markSettled}
          onClick={() => {
            markSettled(dailyGift.key)
            cancelDailyCollect()
            openDailyDialog()
          }}
        />
      )}
      {shown.map((gift, index) => (
        <GiftSlot
          key={gift.key}
          giftKey={gift.key}
          rarity={itemOf(gift.id).rarity}
          arriving={!settled.has(gift.key)}
          collecting={gift.collecting}
          label={t('pet.gift.open')}
          more={index === 0 ? more : 0}
          registerSlot={registerSlot}
          onSettled={markSettled}
          onClick={() => open(gift.key)}
        />
      ))}
      {opened && (
        <GiftReveal
          key={opened.key}
          id={opened.id}
          onKeep={dismiss}
          onWear={isCovered(petSettings.outfit, opened.id) ? undefined : () => {
            wear(opened.id)
            dismiss()
          }}
        />
      )}
    </div>
  )
}

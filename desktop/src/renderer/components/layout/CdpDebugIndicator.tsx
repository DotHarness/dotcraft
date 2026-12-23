import { useId, useRef, useState, type JSX, type KeyboardEvent } from 'react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { totalMemory } from '../../../shared/performanceReadout'
import { ActionTooltip } from '../ui/ActionTooltip'
import { memoryReadout, PerformancePanel } from './PerformancePanel'
import { usePerformanceReadings, type PerformanceReadings } from './usePerformanceReadings'
import styles from './CdpDebugIndicator.module.css'

const READOUT_HIDDEN_KEY = 'dotcraft.performanceReadout.hidden'
const LONG_FRAME_MS = 50

export function CdpDebugIndicator({ enabled }: { enabled: boolean }): JSX.Element | null {
  return enabled ? <LiveCdpDebugIndicator /> : null
}

function LiveCdpDebugIndicator(): JSX.Element {
  const [open, setOpen] = useState(false)
  const [readoutShown, setReadoutShown] = useState(() => localStorage.getItem(READOUT_HIDDEN_KEY) === null)
  const readings = usePerformanceReadings(readoutShown || open)

  function changeReadoutShown(shown: boolean): void {
    setReadoutShown(shown)
    if (shown) localStorage.removeItem(READOUT_HIDDEN_KEY)
    else localStorage.setItem(READOUT_HIDDEN_KEY, 'true')
  }

  return (
    <CdpDebugSignal
      {...readings}
      open={open}
      onOpenChange={setOpen}
      readoutShown={readoutShown}
      onReadoutShownChange={changeReadoutShown}
    />
  )
}

export function CdpDebugSignal({ frames, processes, open, onOpenChange, readoutShown, onReadoutShownChange }: PerformanceReadings & {
  open: boolean
  onOpenChange(open: boolean): void
  readoutShown: boolean
  onReadoutShownChange(shown: boolean): void
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const panelId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const label = t('debug.cdpEnabledTooltip')
  const memory = processes ? memoryReadout(totalMemory(processes.memory), locale) : null

  function closeOnEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation()
    onOpenChange(false)
    triggerRef.current?.focus()
  }

  return (
    <div className={styles.anchor} onKeyDown={closeOnEscape}>
      {readoutShown && (
        <span className={styles.readout}>
          <span className={styles.frameRate} data-slow={frames !== null && frames.longestFrameMs > LONG_FRAME_MS}>
            <span className={styles.value}>{frames?.fps ?? '…'}</span> fps
          </span>
          <span className={styles.memory}>
            <span className={styles.value}>{memory?.value ?? '…'}</span> {memory?.unit ?? 'GB'}
          </span>
        </span>
      )}
      <ActionTooltip label={open ? '' : label} placement="top">
        <button
          ref={triggerRef}
          type="button"
          className={styles.indicator}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => onOpenChange(!open)}
        >
          <span className={styles.signal} data-still={readoutShown || open} aria-hidden="true" />
        </button>
      </ActionTooltip>
      {open && (
        <PerformancePanel
          id={panelId}
          frames={frames}
          processes={processes}
          readoutShown={readoutShown}
          onReadoutShownChange={onReadoutShownChange}
        />
      )}
    </div>
  )
}

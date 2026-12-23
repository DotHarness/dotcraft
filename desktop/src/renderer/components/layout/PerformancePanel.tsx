import type { JSX, ReactNode } from 'react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { totalMemory } from '../../../shared/performanceReadout'
import { PillSwitch } from '../ui/PillSwitch'
import type { PerformanceReadings } from './usePerformanceReadings'
import styles from './CdpDebugIndicator.module.css'

const MB = 1024 * 1024

export function memoryReadout(bytes: number, locale: string): { value: string; unit: string } {
  const megabytes = bytes / MB
  if (megabytes < 1_000) return { value: String(Math.round(megabytes)), unit: 'MB' }
  return {
    value: (megabytes / 1024).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    unit: 'GB'
  }
}

export function PerformancePanel({ id, frames, processes, readoutShown, onReadoutShownChange }: PerformanceReadings & {
  id: string
  readoutShown: boolean
  onReadoutShownChange(shown: boolean): void
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const memory = processes?.memory
  const total = memory ? memoryReadout(totalMemory(memory), locale) : null
  const megabytes = (bytes: number): string => `${Math.round(bytes / MB).toLocaleString(locale)} MB`

  return (
    <div id={id} role="dialog" aria-label={t('debug.performance.title')} className={styles.panel}>
      <dl className={styles.group}>
        <Row lead label={t('debug.performance.frameRate')}>{frames ? `${frames.fps} fps` : '…'}</Row>
        {frames && <Row label={t('debug.performance.longestFrame')}>{frames.longestFrameMs} ms</Row>}
        {processes?.mainDelayMs !== undefined && (
          <Row label={t('debug.performance.mainDelay')}>{processes.mainDelayMs} ms</Row>
        )}
      </dl>
      <dl className={styles.group}>
        <Row lead label={t('debug.performance.memory')}>{total ? `${total.value} ${total.unit}` : '…'}</Row>
        {memory && (
          <>
            {memory.appServers && (
              <Row label={t('debug.performance.appServers', { count: memory.appServers.count })}>
                {megabytes(memory.appServers.bytes)}
              </Row>
            )}
            <Row label={t('debug.performance.window')}>{megabytes(memory.window)}</Row>
            <Row label={t('debug.performance.gpu')}>{megabytes(memory.gpu)}</Row>
            <Row label={t('debug.performance.main')}>{megabytes(memory.main)}</Row>
            {memory.hub !== undefined && <Row label={t('debug.performance.hub')}>{megabytes(memory.hub)}</Row>}
            <Row label={t('debug.performance.other')}>{megabytes(memory.other)}</Row>
          </>
        )}
      </dl>
      <div className={styles.toggle}>
        <span>{t('debug.performance.show')}</span>
        <PillSwitch
          size="sm"
          checked={readoutShown}
          aria-label={t('debug.performance.show')}
          onChange={onReadoutShownChange}
        />
      </div>
    </div>
  )
}

function Row({ label, lead = false, children }: { label: string; lead?: boolean; children: ReactNode }): JSX.Element {
  return (
    <div className={lead ? styles.leadRow : styles.row}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

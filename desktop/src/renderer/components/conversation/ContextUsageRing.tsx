import { useEffect, useState, type CSSProperties } from 'react'
import type { ContextUsage } from '../../stores/contextUsage'
import { useConversationStore } from '../../stores/conversationStore'
import { useT } from '../../contexts/LocaleContext'
import { formatCompactCount } from '../../utils/formatCompactCount'
import { COMPOSER_FOOTER_CONTROL_HEIGHT } from './ComposerShell'
import styles from './ContextUsageRing.module.css'
import { revealContext } from './summary/view'

const SIZE = 14
const STROKE = 2
const RADIUS = (SIZE - STROKE) / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
const ROOT_STYLE = { '--context-ring-size': `${COMPOSER_FOOTER_CONTROL_HEIGHT}px` } as CSSProperties

export function ThreadContextUsageRing(): JSX.Element | null {
  const usage = useConversationStore((s) => s.contextUsage)
  return <ContextUsageRing usage={usage} onSelect={revealContext} />
}

export function ContextUsageRing({ usage, onSelect }: {
  usage: ContextUsage | null
  onSelect?: (fromKeyboard: boolean) => void
}): JSX.Element | null {
  const t = useT()
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    if (!hovered) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setHovered(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hovered])

  if (!usage || usage.contextWindow <= 0) return null

  const filled = Math.max(0, Math.min(1, usage.tokens / usage.contextWindow))
  const percent = Math.round(filled * 100)
  const shared = {
    style: ROOT_STYLE,
    'aria-label': t('contextRing.ariaLabel', { percent }),
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: () => setHovered(true),
    onBlur: () => setHovered(false)
  }
  const content = (
    <>
      <svg className={styles.ring} width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden>
        <circle className={styles.track} cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} />
        <circle
          className={styles.used}
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeDasharray={`${CIRCUMFERENCE * filled} ${CIRCUMFERENCE}`}
          strokeLinecap="round"
        />
      </svg>
      {hovered && (
        <span role="tooltip" className={styles.tooltip}>
          <span className={styles.title}>{t('contextRing.tooltip.title')}</span>
          <span className={styles.line}>{t('contextRing.tooltip.used', { percent, left: 100 - percent })}</span>
          <span className={styles.tokens}>
            {t('contextRing.tooltip.tokens', {
              used: formatCompactCount(Math.min(usage.tokens, usage.contextWindow)),
              total: formatCompactCount(usage.contextWindow)
            })}
          </span>
        </span>
      )}
    </>
  )

  if (!onSelect) return <span {...shared} role="img" tabIndex={0} className={styles.root}>{content}</span>
  return (
    <button
      {...shared}
      type="button"
      className={`${styles.root} ${styles.interactive}`}
      onClick={(event) => {
        setHovered(false)
        onSelect(event.detail === 0)
      }}
    >
      {content}
    </button>
  )
}

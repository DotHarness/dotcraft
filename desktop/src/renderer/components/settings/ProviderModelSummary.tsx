import type { JSX } from 'react'
import { Zap } from 'lucide-react'
import styles from './ProviderModelSummary.module.css'
import { useT } from '../../contexts/LocaleContext'
import type { MessageKey } from '../../../shared/locales'
import type { ModelPreference, ModelPreferenceReasoningEffort, ModelPreferenceSpeed } from '../../../shared/modelPreference'
import { UltrafastIcon } from '../conversation/ModelPickerSpeed'

interface ProviderModelSummaryProps {
  main: ModelPreference | null
  mainLabel?: string
}

const reasoningLabelKeys: Record<ModelPreferenceReasoningEffort, MessageKey> = {
  low: 'composer.reasoning.low',
  medium: 'composer.reasoning.medium',
  high: 'composer.reasoning.high',
  extraHigh: 'composer.reasoning.extraHigh',
  max: 'composer.reasoning.max',
  ultra: 'composer.reasoning.ultra',
  persistent: 'composer.reasoning.persistent'
}

export function ProviderModelSummary({ main, mainLabel }: ProviderModelSummaryProps): JSX.Element | null {
  const t = useT()
  if (!main) return null

  const reasoningLabel = (preference: ModelPreference): string | null =>
    preference.reasoning.enabled ? t(reasoningLabelKeys[preference.reasoning.effort]) : null

  const clause = (label: string, value: string, speed: ModelPreferenceSpeed): JSX.Element => (
    <span className={styles.clause}>
      <span>{label}</span>
      {speed !== 'standard' && (
        <span
          role="img"
          aria-label={t(speed === 'ultrafast' ? 'composer.speed.ultrafast' : 'composer.speed.fast')}
          className={styles.fast}
        >
          {speed === 'ultrafast'
            ? <UltrafastIcon size={11} strokeWidth={2.4} />
            : <Zap aria-hidden size={11} strokeWidth={2.4} fill="currentColor" />}
        </span>
      )}
      <span className={styles.value}>{value}</span>
    </span>
  )

  const preferenceClause = (label: string, preference: ModelPreference): JSX.Element => clause(
    label,
    [
      preference.model,
      reasoningLabel(preference),
    ].filter(Boolean).join(' · '),
    preference.speed
  )

  return (
    <div className={styles.row}>
      {preferenceClause(mainLabel ?? t('settings.llm.providerSummaryMain'), main)}
    </div>
  )
}

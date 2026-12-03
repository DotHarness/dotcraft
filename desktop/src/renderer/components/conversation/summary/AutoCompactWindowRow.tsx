import { useId, useState, type JSX, type ReactNode } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { formatCompactCount } from '../../../utils/formatCompactCount'
import { ActionTooltip } from '../../ui/ActionTooltip'
import { Select, type SelectOption } from '../../ui/Select'
import { autoCompactWindowMenu, type AutoCompactWindowChoice } from './autoCompactWindow'

const AUTO = 'auto'

export function AutoCompactWindowRow({
  choice,
  usedTokens,
  running,
  onChange
}: {
  choice: AutoCompactWindowChoice
  usedTokens: number
  running: boolean
  onChange: (tokens: number | null) => Promise<void>
}): JSX.Element {
  const t = useT()
  const hintId = useId()
  const [saving, setSaving] = useState(false)
  const menu = autoCompactWindowMenu(choice, usedTokens)

  const optionLabel = (text: string, extra: { recommended?: boolean; tooSmall?: boolean }): ReactNode => (
    extra.recommended || extra.tooSmall ? (
      <span className="conversation-summary-context__window-option">
        {text}
        {extra.recommended ? <span data-kind="recommended">{t('summary.context.windowRecommended')}</span> : null}
        {extra.tooSmall ? <span data-kind="too-small">{t('summary.context.windowTooSmall')}</span> : null}
      </span>
    ) : text
  )

  const options: SelectOption[] = [
    {
      value: AUTO,
      disabled: menu.autoTooSmall,
      label: optionLabel(t('summary.context.windowAuto', { tokens: formatCompactCount(choice.autoTokens) }), {
        recommended: menu.autoRecommended,
        tooSmall: menu.autoTooSmall
      })
    },
    ...menu.sizes.map(({ tokens, tooSmall }) => ({
      value: String(tokens),
      disabled: tooSmall,
      label: optionLabel(formatCompactCount(tokens), { tooSmall })
    }))
  ]

  const change = async (value: string): Promise<void> => {
    setSaving(true)
    try {
      await onChange(value === AUTO ? null : Number(value))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="conversation-summary-context__window">
      <div className="conversation-summary-context__window-head">
        <span>{t('summary.context.window')}</span>
        <ActionTooltip label={running ? t('summary.context.windowAfterTurn') : ''}>
          <Select
            appearance="frameless"
            menuAlign="end"
            value={choice.tokens === null ? AUTO : String(choice.tokens)}
            options={options}
            onValueChange={change}
            disabled={saving || running}
            ariaLabel={t('summary.context.window')}
            valueProps={{ 'aria-describedby': hintId }}
          />
        </ActionTooltip>
      </div>
      <p id={hintId} className="conversation-summary-context__note">{t('summary.context.windowHint')}</p>
    </div>
  )
}

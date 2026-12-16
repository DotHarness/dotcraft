import type { CSSProperties, JSX } from 'react'
import { CornerDownLeft } from 'lucide-react'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Button } from '../ui/Button'
import type { ShortcutSpec } from '../ui/shortcutKeys'

export function isActivatableTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button, a[href]') != null
}

interface DecisionDismissButtonProps {
  label: string
  onClick: () => void
  ariaLabel?: string
  tooltipLabel?: string
  shortcut?: ShortcutSpec
  disabled?: boolean
  /** Off where the decision has no keyboard shortcut. */
  keyHint?: boolean
}

interface DecisionSubmitButtonProps {
  label: string
  onClick: () => void
  disabled?: boolean
  keyHint?: boolean
}

export const decisionComposerBodyStyle: CSSProperties = {
  display: 'grid',
  gap: '8px'
}

export const decisionComposerChoiceListStyle: CSSProperties = {
  display: 'grid',
  gap: '4px',
  minWidth: 0
}

export const decisionComposerTitleRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: '12px',
  color: 'var(--text-primary)'
}

export const decisionComposerTitleStyle: CSSProperties = {
  minWidth: 0,
  flex: '1 1 auto',
  overflowWrap: 'anywhere',
  color: 'var(--text-primary)',
  fontSize: 'var(--conversation-font-size)',
  fontWeight: 600,
  lineHeight: 'var(--conversation-line-height)'
}

export const decisionComposerFooterActionsStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px'
}

export function DecisionDismissButton({
  label,
  onClick,
  ariaLabel,
  tooltipLabel,
  shortcut,
  disabled = false,
  keyHint = true
}: DecisionDismissButtonProps): JSX.Element {
  const button = (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      aria-label={ariaLabel ?? label}
      disabled={disabled}
    >
      <span>{label}</span>
      {keyHint && <span style={decisionKbdChipStyle}>Esc</span>}
    </Button>
  )

  if (!shortcut) return button

  return (
    <ActionTooltip label={tooltipLabel ?? label} shortcut={shortcut} placement="top">
      {button}
    </ActionTooltip>
  )
}

export function DecisionSubmitButton({
  label,
  onClick,
  disabled = false,
  keyHint = true
}: DecisionSubmitButtonProps): JSX.Element {
  return (
    <Button
      variant="primary"
      size="sm"
      onClick={onClick}
      disabled={disabled}
    >
      <span>{label}</span>
      {keyHint && <CornerDownLeft size={14} strokeWidth={1.9} aria-hidden="true" />}
    </Button>
  )
}

const decisionKbdChipStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: '28px',
  height: '20px',
  padding: '0 6px',
  borderRadius: '4px',
  border: '1px solid var(--border-default)',
  background: 'var(--bg-secondary)',
  color: 'var(--text-secondary)',
  fontSize: 'var(--conversation-meta-size)',
  fontFamily: 'var(--font-mono, ui-monospace)'
}

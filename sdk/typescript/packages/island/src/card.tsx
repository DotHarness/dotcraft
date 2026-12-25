import type { ReactNode, Ref } from 'react'
import { IslandButton } from './parts.js'

export interface IslandHeadProps {
  open: boolean
  onToggle: () => void
  disabled?: boolean
  expandLabel: string
  collapseLabel: string
  children: ReactNode
}

export function IslandHead({ open, onToggle, disabled = false, expandLabel, collapseLabel, children }: IslandHeadProps) {
  return (
    <button
      className="dci-head"
      type="button"
      disabled={disabled}
      aria-expanded={disabled ? undefined : open}
      aria-label={disabled ? undefined : open ? collapseLabel : expandLabel}
      onClick={onToggle}
    >
      {children}
    </button>
  )
}

export interface IslandChoice {
  id: string
  label: string
  primary?: boolean
}

export interface IslandChoicesProps {
  label: string
  detail?: ReactNode
  note?: ReactNode
  choices: IslandChoice[]
  onChoose: (id: string) => void
  firstRef?: Ref<HTMLButtonElement>
}

export function IslandChoices({ label, detail, note, choices, onChoose, firstRef }: IslandChoicesProps) {
  return (
    <div className="dci-choices">
      {detail}
      <div className="dci-choices__options" role="group" aria-label={label}>
        {note && <span className="dci-choices__note">{note}</span>}
        {choices.map((choice, index) => (
          <IslandButton
            key={choice.id}
            ref={index === 0 ? firstRef : undefined}
            variant={choice.primary ? 'primary' : 'secondary'}
            onClick={() => onChoose(choice.id)}
          >
            {choice.label}
          </IslandButton>
        ))}
      </div>
    </div>
  )
}

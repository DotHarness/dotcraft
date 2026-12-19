import { useRef, useState, type JSX } from 'react'
import { Folder } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import type { PopupAnchor } from '../ui/anchoredPopup'
import type { ProjectAppearance } from '../../../shared/projectAppearance'
import { ProjectAppearancePicker } from './ProjectAppearancePicker'
import { ProjectMarkerIcon } from './ProjectMarker'
import styles from './ProjectAppearanceButton.module.css'

export function ProjectAppearanceButton({
  appearance,
  projectName,
  disabled = false,
  inline = false,
  fallback,
  onChange
}: {
  appearance: ProjectAppearance | null
  projectName: string
  disabled?: boolean
  inline?: boolean
  fallback?: JSX.Element
  onChange(appearance: ProjectAppearance | null): void
}): JSX.Element {
  const t = useT()
  const [anchor, setAnchor] = useState<PopupAnchor | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const label = projectName
    ? t('projectAppearance.changeFor', { project: projectName })
    : t('projectAppearance.change')

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={inline ? styles.inline : undefined}
        aria-label={label}
        title={inline ? undefined : label}
        aria-haspopup="dialog"
        aria-expanded={anchor != null}
        disabled={disabled}
        onClick={(event) => {
          if (anchor) {
            setAnchor(null)
            return
          }
          const rect = event.currentTarget.getBoundingClientRect()
          setAnchor({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
        }}
      >
        {appearance
          ? <ProjectMarkerIcon appearance={appearance} size={16} strokeWidth={1.8} />
          : fallback ?? <Folder size={16} strokeWidth={1.8} aria-hidden />}
      </button>
      {anchor && (
        <ProjectAppearancePicker
          anchor={anchor}
          appearance={appearance}
          onChange={onChange}
          onClose={() => setAnchor(null)}
          triggerRef={buttonRef}
          container={inline ? buttonRef.current?.parentElement : undefined}
        />
      )}
    </>
  )
}

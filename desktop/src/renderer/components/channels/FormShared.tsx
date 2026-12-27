import { useT } from '../../contexts/LocaleContext'
import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, X } from 'lucide-react'
import { IconButton } from '../ui/IconButton'
import { Input } from '../ui/Input'

interface SecretInputProps {
  id?: string
  value: string
  placeholder?: string
  ariaLabel?: string
  disabled?: boolean
  onChange: (value: string) => void
  /** Monospace value — for keys, tokens, and other literal secrets. */
  mono?: boolean
  /** A value is stored but not readable. `value` holds only its replacement. */
  saved?: boolean
  onClear?: () => void
}

export function SecretInput({
  id,
  value,
  placeholder,
  ariaLabel,
  disabled = false,
  onChange,
  mono = false,
  saved = false,
  onClear
}: SecretInputProps): JSX.Element {
  const t = useT()
  const [visible, setVisible] = useState(false)
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const empty = value === ''
  const keepsSaved = saved && empty
  const clearable = keepsSaved && onClear != null

  useEffect(() => {
    if (empty) setVisible(false)
  }, [empty])

  return (
    <div style={{ position: 'relative' }}>
      <Input
        ref={inputRef}
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={keepsSaved ? focused ? t('common.keepSecret') : '••••••••••••' : placeholder}
        aria-label={ariaLabel}
        disabled={disabled}
        mono={mono && !keepsSaved}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{ paddingRight: clearable ? '62px' : '36px' }}
      />
      <div
        style={{
          position: 'absolute',
          right: '8px',
          top: '50%',
          display: 'flex',
          gap: '2px',
          transform: 'translateY(-50%)'
        }}
      >
        {clearable && (
          <IconButton
            size={24}
            radius={6}
            label={t('common.clearSecret')}
            tooltipLabel={t('common.clearSecret')}
            disabled={disabled}
            onClick={() => {
              onClear()
              inputRef.current?.focus()
            }}
            icon={<X size={14} aria-hidden />}
          />
        )}
        <IconButton
          size={24}
          radius={6}
          label={visible ? t('common.hideSecret') : t('common.showSecret')}
          aria-pressed={visible}
          disabled={disabled || empty}
          onClick={() => setVisible((current) => !current)}
          icon={visible ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        />
      </div>
    </div>
  )
}

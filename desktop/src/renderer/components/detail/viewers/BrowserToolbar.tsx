import type { JSX, ReactNode } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, Square } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import { IconButton } from '../../ui/IconButton'
import { BrowserAddressField, type BrowserAddressFieldProps } from './BrowserAddressField'

export interface BrowserToolbarProps extends Omit<BrowserAddressFieldProps, 'onDismiss'> {
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  onBack: () => void
  onForward: () => void
  onReload: () => void
  onStop: () => void
  onAddressDismiss?: () => void
  annotate?: ReactNode
  controls?: ReactNode
}

export function BrowserToolbar({
  url,
  loading,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onReload,
  onStop,
  onNavigate,
  onSwitchTab,
  otherTabs,
  onOpenExternal,
  onAddressDismiss,
  annotate,
  controls
}: BrowserToolbarProps): JSX.Element {
  const t = useT()
  const reloadLabel = loading ? t('viewer.browser.stop') : t('viewer.browser.reload')
  return (
    <div className="dc-browser-toolbar">
      <NavigationButton
        label={t('viewer.browser.back')}
        icon={<ArrowLeft size={16} aria-hidden />}
        disabled={!canGoBack}
        onClick={onBack}
      />
      <NavigationButton
        label={t('viewer.browser.forward')}
        icon={<ArrowRight size={16} aria-hidden />}
        disabled={!canGoForward}
        onClick={onForward}
      />
      <NavigationButton
        label={reloadLabel}
        icon={loading ? <Square size={14} aria-hidden /> : <RotateCw size={16} aria-hidden />}
        onClick={loading ? onStop : onReload}
      />
      <BrowserAddressField url={url} onNavigate={onNavigate} onSwitchTab={onSwitchTab} otherTabs={otherTabs}
        onDismiss={onAddressDismiss} onOpenExternal={onOpenExternal} />
      <div className="dc-browser-toolbar__actions">
        {annotate}
        {controls}
      </div>
      {loading && <div className="dc-browser-toolbar__progress" aria-hidden="true" />}
    </div>
  )
}

function NavigationButton({
  label,
  icon,
  disabled,
  onClick
}: {
  label: string
  icon: ReactNode
  disabled?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <IconButton
      icon={icon}
      label={label}
      tooltipLabel={label}
      tooltipPlacement="bottom"
      disabledReason={label}
      disabled={disabled}
      onClick={onClick}
    />
  )
}

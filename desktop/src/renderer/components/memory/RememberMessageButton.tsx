import type { JSX } from 'react'
import type { DesktopPluginAssistantMessageModel } from '@dotcraft/plugin'
import { useT } from '../../contexts/LocaleContext'
import { useConfigValue } from '../../stores/configStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { quoteMessageInComposer } from '../conversation/quoteMessage'
import { IconButton } from '../ui/IconButton'
import { MemoryIcon } from './MemoryIcon'

export function RememberMessageButton({ message, visible, size = 24 }: {
  message: DesktopPluginAssistantMessageModel
  visible: boolean
  size?: number
}): JSX.Element | null {
  const t = useT()
  const available = useConnectionStore((state) => state.capabilities?.memoryManagement === true)
  const enabled = useConfigValue('Memory.Enabled') !== false
  if (!available || !enabled || !message.text.trim()) return null
  return (
    <IconButton
      size={size}
      radius={6}
      icon={<MemoryIcon size={size < 24 ? 13 : 14} aria-hidden />}
      label={t('memory.remember')}
      tooltipLabel={t('memory.remember')}
      tooltipPlacement="top"
      tooltipWrapperStyle={{
        position: 'static',
        display: 'inline-flex',
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? 'auto' : 'none',
        transition: 'opacity 120ms ease'
      }}
      onClick={() => quoteMessageInComposer(message, t('memory.rememberPrompt'))}
    />
  )
}

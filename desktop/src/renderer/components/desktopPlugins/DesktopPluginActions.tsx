import type {
  DesktopPluginAssistantMessageModel
} from '@dotcraft/plugin'

import { useLocale } from '../../contexts/LocaleContext'
import {
  isDesktopPluginContributionAvailable,
  resolveDesktopPluginLabel,
  useDesktopPluginRegistry
} from '../../plugins/desktopPluginRegistry'
import { IconButton } from '../ui/IconButton'
import { resolveDesktopPluginIcon } from './DesktopPluginIcon'
import { DesktopPluginContributionBoundary } from './DesktopPluginContributionBoundary'
import styles from './DesktopPluginContributions.module.css'

export function DesktopPluginMessageActions({
  message,
  visible,
  size = 24
}: {
  message: DesktopPluginAssistantMessageModel
  visible: boolean
  size?: number
}): JSX.Element | null {
  const locale = useLocale()
  const contributions = useDesktopPluginRegistry((state) => state.messageActions)
    .filter((contribution) => isDesktopPluginContributionAvailable(contribution, message))
  if (contributions.length === 0) return null

  return (
    <div className={styles.messageActions} data-visible={visible}>
      {contributions.map((contribution) => {
        const Icon = resolveDesktopPluginIcon(contribution.icon)
        const label = resolveDesktopPluginLabel(contribution.label, locale)
        return (
          <DesktopPluginContributionBoundary
            key={`${contribution.contributionKey}:${contribution.revision}`}
            identity={contribution.contributionKey}
            fallback={null}
          >
            <IconButton
              size={size}
              radius={6}
              label={label}
              tooltipLabel={`${label} · ${contribution.host.plugin.displayName}`}
              tooltipPlacement="top"
              icon={<Icon size={size < 24 ? 13 : 14} aria-hidden />}
              onClick={() => {
                void contribution.execute(message, contribution.host)
              }}
            />
          </DesktopPluginContributionBoundary>
        )
      })}
    </div>
  )
}

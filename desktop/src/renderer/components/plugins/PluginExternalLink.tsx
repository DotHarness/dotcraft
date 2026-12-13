import { ExternalLink, Link } from 'lucide-react'
import { ActionTooltip } from '../ui/ActionTooltip'
import styles from './PluginExternalLink.module.css'

export function resolvePluginExternalUrl(href?: string | null): string | null {
  const value = href?.trim()
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
      return parsed.href
    }
  } catch {
    return null
  }
  return null
}

export function PluginExternalLink({ label, href, header = false }: {
  label: string
  href: string
  header?: boolean
}): JSX.Element {
  return (
    <ActionTooltip label={label}>
      <a
        href={href}
        className={header ? styles.header : styles.info}
        aria-label={label}
        onClick={(event) => {
          event.preventDefault()
          void window.api.shell.openExternal(href).catch(() => undefined)
        }}
      >
        {header ? <Link size={15} aria-hidden /> : <ExternalLink size={14} aria-hidden />}
      </a>
    </ActionTooltip>
  )
}

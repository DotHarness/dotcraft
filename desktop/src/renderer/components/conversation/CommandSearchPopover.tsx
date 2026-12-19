import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Box } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import {
  resolveDesktopPluginLabel,
  type ActiveDesktopPluginCommand
} from '../../plugins/desktopPluginRegistry'
import { useSkillsStore } from '../../stores/skillsStore'
import { resolveDesktopPluginIcon } from '../desktopPlugins/DesktopPluginIcon'
import { fuzzyFilter, fuzzyHighlightRanges } from '../../utils/fuzzyMatch'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Button } from '../ui/Button'
import { IdentityMark } from '../ui/IdentityMark'
import {
  MentionRowIcon,
  MentionSectionHeader,
  mentionEmptyStyle,
  MentionPopoverSurface,
  mentionRowDescStyle,
  mentionRowNameStyle,
  mentionRowStyle
} from './mentionPopoverUi'
import { filterSlashSkills, type SlashSkillInfo } from './useSlashSkills'

export interface SlashSystemActionInfo {
  id: string
  label: string
  description: string
  keywords?: string[]
  icon?: ReactNode
}

interface CommandSearchPopoverProps {
  query: string
  visible: boolean
  loading: boolean
  systemActions?: SlashSystemActionInfo[]
  desktopCommands?: readonly ActiveDesktopPluginCommand[]
  skills?: SlashSkillInfo[]
  onSelectSystemAction?: (actionId: string) => void
  onSelectDesktopCommand?: (contributionKey: string) => void
  onSelectSkill?: (skillName: string) => void
  onDismiss: () => void
}

interface CommandEntry {
  key: string
  header?: string
  label: string
  description: string
  path?: string
  icon: ReactNode
  select: () => void
}

export function CommandSearchPopover({
  query,
  visible,
  loading,
  systemActions,
  desktopCommands,
  skills,
  onSelectSystemAction,
  onSelectDesktopCommand,
  onSelectSkill,
  onDismiss
}: CommandSearchPopoverProps): JSX.Element | null {
  const t = useT()
  const locale = useLocale()
  const skillsError = useSkillsStore((s) => skills !== undefined ? s.error : null)
  const fetchSkills = useSkillsStore((s) => s.fetchSkills)
  const containerRef = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<{ query: string; key: string }>()
  const entries = useMemo(() => {
    const results: CommandEntry[] = []
    if (!visible) return results

    if (systemActions && onSelectSystemAction) {
      const matches = fuzzyFilter(systemActions, query, (action) => [
        action.label, action.id, ...(action.keywords ?? [])
      ])
      for (const action of matches) {
        results.push({
          key: `system:${action.id}`,
          label: action.label,
          description: action.description,
          icon: <MentionRowIcon tint="var(--info)">{action.icon}</MentionRowIcon>,
          select: () => onSelectSystemAction(action.id)
        })
      }
    }

    if (desktopCommands && onSelectDesktopCommand) {
      const matches = fuzzyFilter(desktopCommands, query, (command) => [
        resolveDesktopPluginLabel(command.label, locale), command.id
      ])
      matches.forEach((command, index) => {
        const Icon = resolveDesktopPluginIcon(command.icon)
        const description = command.description ? resolveDesktopPluginLabel(command.description, locale) : null
        const plugin = command.host.plugin.displayName
        results.push({
          key: `desktop:${command.contributionKey}`,
          header: index === 0 ? t('slashSearch.desktopCommandsGroup') : undefined,
          label: resolveDesktopPluginLabel(command.label, locale),
          description: description ? `${description} · ${plugin}` : plugin,
          icon: (
            <MentionRowIcon tint="var(--accent)">
              <Icon size={15} strokeWidth={2} aria-hidden />
            </MentionRowIcon>
          ),
          select: () => onSelectDesktopCommand(command.contributionKey)
        })
      })
    }

    if (skills && onSelectSkill) {
      filterSlashSkills(skills, query).forEach((skill, index) => {
        const description = skill.description || t('slashSearch.noDescription')
        results.push({
          key: `skill:${skill.name}`,
          header: index === 0 ? t('slashSearch.skillsGroup') : undefined,
          label: skill.name,
          description: skill.sourceLabel ? `${skill.sourceLabel} · ${description}` : description,
          path: skill.path ?? undefined,
          icon: (
            <MentionRowIcon tint="var(--ref-skill)">
              {skill.iconUrl ? (
                <IdentityMark role="compact" size={16} src={skill.iconUrl} fallback={null} />
              ) : (
                <Box size={15} strokeWidth={2} aria-hidden />
              )}
            </MentionRowIcon>
          ),
          select: () => onSelectSkill(skill.name)
        })
      })
    }

    return results
  }, [
    desktopCommands, locale, onSelectDesktopCommand, onSelectSkill, onSelectSystemAction,
    query, skills, systemActions, t, visible
  ])

  const retained = selection?.query === query ? entries.findIndex((entry) => entry.key === selection.key) : -1
  const highlight = Math.max(0, retained)
  const activeKey = entries[highlight]?.key
  useLayoutEffect(() => {
    if (retained < 0) setSelection(activeKey ? { query, key: activeKey } : undefined)
  }, [activeKey, query, retained])

  const dismissMiss = visible && !loading && !skillsError && entries.length === 0 && /\s/.test(query)
  useEffect(() => {
    if (dismissMiss) onDismiss()
  }, [dismissMiss, onDismiss])

  useEffect(() => {
    if (!visible || dismissMiss) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return

      const { key } = event
      if (key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onDismiss()
        return
      }

      const active = entries[highlight]
      if (!active || (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Enter' && key !== 'Tab')) return
      event.preventDefault()
      event.stopPropagation()
      if (key === 'Enter' || key === 'Tab') {
        active.select()
        return
      }

      const delta = key === 'ArrowDown' ? 1 : -1
      const next = (highlight + delta + entries.length) % entries.length
      setSelection({ query, key: entries[next].key })
      const row = containerRef.current?.querySelector<HTMLElement>(`[data-entry-index="${next}"]`)
      row?.scrollIntoView?.({ block: 'nearest' })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [dismissMiss, entries, highlight, onDismiss, query, visible])

  if (!visible || dismissMiss) return null

  return (
    <MentionPopoverSurface popupRef={containerRef} open={visible} role="listbox" maxHeight={280}>
      {entries.map((entry, index) => (
        <Fragment key={entry.key}>
          {entry.header && <MentionSectionHeader label={entry.header} />}
          <ActionTooltip
            label={entry.description}
            detail={entry.path}
            wrapperStyle={{ display: 'block', width: '100%' }}
          >
            <button
              type="button"
              role="option"
              data-entry-index={index}
              aria-selected={index === highlight}
              onMouseMove={() => {
                if (index !== highlight) setSelection({ query, key: entry.key })
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={entry.select}
              className="dotcraft-sidebar-row-radius"
              style={mentionRowStyle(index === highlight)}
            >
              {entry.icon}
              <span style={mentionRowNameStyle}>{highlightMatch(entry.label, query)}</span>
              <span style={mentionRowDescStyle}>{entry.description}</span>
            </button>
          </ActionTooltip>
        </Fragment>
      ))}
      {loading && <div role="status" style={mentionEmptyStyle}>{t('slashSearch.loading')}</div>}
      {!loading && skillsError && (
        <div role="alert" style={mentionEmptyStyle}>
          {t('slashSearch.skillsLoadFailed')}
          <Button
            size="sm"
            variant="ghost"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { void fetchSkills() }}
          >
            {t('common.retry')}
          </Button>
        </div>
      )}
      {!loading && !skillsError && entries.length === 0 && (
        <div role="status" style={mentionEmptyStyle}>
          {t(query.trim() ? 'slashSearch.noMatch' : 'slashSearch.hint')}
        </div>
      )}
    </MentionPopoverSurface>
  )
}

function highlightMatch(name: string, query: string): JSX.Element {
  const target = name.replace(/^\/+/, '')
  const ranges = fuzzyHighlightRanges(target, query)
  if (ranges.length === 0) return <>{target}</>
  const parts: ReactNode[] = []
  let cursor = 0
  for (const range of ranges) {
    if (range.start > cursor) parts.push(target.slice(cursor, range.start))
    parts.push(<span key={range.start} style={{ color: 'var(--accent)' }}>{target.slice(range.start, range.end)}</span>)
    cursor = range.end
  }
  if (cursor < target.length) parts.push(target.slice(cursor))
  return <>{parts}</>
}

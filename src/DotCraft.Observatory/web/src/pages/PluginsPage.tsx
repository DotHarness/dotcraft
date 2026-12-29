import { Fragment, useMemo, useState } from 'react'
import { BookOpen, Puzzle, Webhook, Wrench } from 'lucide-react'
import usageStyles from '@renderer/components/settings/usage/usage.module.css'
import { DisclosureChevron } from '@renderer/components/ui/DisclosureChevron'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { CountBar, FailureCell, Hint, Message, RangePage, Section } from '../components/parts'
import type { PluginPart, PluginStats } from '../lib/api'
import { useObservatory } from '../lib/context'
import { formatRecent } from '../lib/format'
import { useRangeLoad } from '../lib/useLoad'

const PART_ICONS = { skill: BookOpen, tool: Wrench, hook: Webhook }

/** Hooks run on their own, so they do not rank a plugin. */
const usesOf = (plugin: PluginStats) => plugin.parts.reduce((sum, part) => sum + (part.kind === 'hook' ? 0 : part.uses), 0)

export function PluginsPage() {
  const { copy } = useObservatory()
  const state = useRangeLoad(async ({ get }) => ({ stats: await get<PluginStats[]>('plugins') }))
  return (
    <RangePage title={copy.nav.plugins} state={state}>
      {(data) => (data?.stats.length === 0 ? <Message>{copy.pluginsEmpty}</Message> : <PluginContent stats={data?.stats} />)}
    </RangePage>
  )
}

function PluginContent({ stats }: { stats?: PluginStats[] }) {
  const { copy } = useObservatory()
  const plugins = useMemo(() => stats?.filter((entry) => entry.plugin).sort((a, b) => usesOf(b) - usesOf(a)), [stats])
  const loose = stats?.find((entry) => !entry.plugin)
  return (
    <>
      {plugins?.length === 0 ? null : <PluginTable plugins={plugins} />}
      {loose ? <Section title={copy.otherParts}><LooseTable parts={loose.parts} /></Section> : null}
    </>
  )
}

const KINDS = ['skill', 'tool', 'hook'] as const

function PluginTable({ plugins }: { plugins?: PluginStats[] }) {
  const { copy, locale } = useObservatory()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className={usageStyles.frame}>
      <div className="obs-table obs-plugins" role="table" aria-label={copy.nav.plugins}>
        <div className="obs-table__head" role="row">
          <span role="columnheader">{copy.plugin}</span>
          {KINDS.map((kind) => <span key={kind} role="columnheader">{copy.partCounts[kind]}</span>)}
          <span role="columnheader">{copy.failureRate}</span>
          <span role="columnheader">{copy.people}</span>
          <span role="columnheader">{copy.lastUsed}</span>
        </div>
        {!plugins
          ? Array.from({ length: 5 }, (_, index) => <div key={index} className="obs-table__row"><Skeleton width={120 + (index % 3) * 24} height={12} /></div>)
          : plugins.map((entry) => {
              const expanded = open === entry.plugin
              return (
                <Fragment key={entry.plugin}>
                  <div className="obs-table__row" role="row" data-interactive="" onClick={() => setOpen(expanded ? null : entry.plugin)}>
                    <span role="cell" className="obs-tool-name">
                      <Puzzle size={16} strokeWidth={1.6} className="obs-tool-icon" aria-hidden="true" />
                      <button type="button" className="obs-row-button" aria-expanded={expanded}><span className="obs-truncate">{entry.plugin}</span></button>
                      <DisclosureChevron expanded={expanded} />
                    </span>
                    <KindCounts parts={entry.parts} />
                    <PartFailures parts={entry.parts} />
                    <span role="cell">{entry.users}</span>
                    <span role="cell">{formatRecent(entry.lastUsedAt, locale)}</span>
                  </div>
                  {expanded ? entry.parts.map((part) => (
                    <div key={`${part.kind}/${part.name}/${part.origin}`} className="obs-table__row" role="row" data-nested="">
                      <PartName part={part} />
                      <KindCounts parts={[part]} blank />
                      <PartFailures parts={[part]} />
                      <span role="cell" />
                      <span role="cell" />
                    </div>
                  )) : null}
                </Fragment>
              )
            })}
      </div>
    </div>
  )
}

function KindCounts({ parts, blank }: { parts: PluginPart[]; blank?: boolean }) {
  const { locale } = useObservatory()
  return KINDS.map((kind) => {
    const own = parts.filter((part) => part.kind === kind)
    return own.length > 0
      ? <span key={kind} role="cell">{own.reduce((sum, part) => sum + part.uses, 0).toLocaleString(locale)}</span>
      : <span key={kind} role="cell" className="obs-quiet">{blank ? '' : '—'}</span>
  })
}

function PartFailures({ parts }: { parts: PluginPart[] }) {
  const checked = parts.filter((part) => part.failures !== null)
  if (checked.length === 0) return <span role="cell" className="obs-quiet">—</span>
  return <FailureCell failures={checked.reduce((sum, part) => sum + (part.failures ?? 0), 0)} total={checked.reduce((sum, part) => sum + part.uses, 0)} />
}

function PartName({ part, kind }: { part: PluginPart; kind?: string }) {
  const { copy, locale } = useObservatory()
  const Icon = PART_ICONS[part.kind]
  const name = <span className="obs-truncate" tabIndex={part.explicitUses ? 0 : undefined}>{part.name}</span>
  return (
    <span role="cell" className="obs-tool-name">
      <Icon size={16} strokeWidth={1.6} className="obs-tool-icon" aria-hidden="true" />
      {part.explicitUses ? <Hint label={copy.explicitUses(part.explicitUses.toLocaleString(locale))}>{name}</Hint> : name}
      {kind ? <span className="obs-quiet obs-nowrap">{kind}</span> : null}
    </span>
  )
}

function LooseTable({ parts }: { parts: PluginPart[] }) {
  const { copy } = useObservatory()
  const max = Math.max(...parts.map((part) => part.uses))
  return (
    <div className={usageStyles.frame}>
      <div className="obs-table obs-parts" role="table" aria-label={copy.otherParts}>
        {parts.map((part) => (
          <div key={`${part.kind}/${part.name}/${part.origin}`} className="obs-table__row" role="row">
            <PartName part={part} kind={part.origin ? `${copy.partKinds[part.kind]} (${copy.origins[part.origin] ?? part.origin})` : copy.partKinds[part.kind]} />
            <CountBar value={part.uses} max={max} />
            <PartFailures parts={[part]} />
          </div>
        ))}
      </div>
    </div>
  )
}

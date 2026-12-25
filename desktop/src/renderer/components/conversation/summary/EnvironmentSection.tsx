import type {
  DesktopPluginProjectActionIcon,
  DesktopPluginProjectActionsSnapshot,
  MenuEntry
} from '@dotcraft/plugin'
import {
  Bug,
  Ellipsis,
  FileDiff,
  FlaskConical,
  MessagesSquare,
  Play,
  Plus,
  Settings2,
  SlidersHorizontal,
  TriangleAlert,
  Wrench
} from 'lucide-react'
import { TerminalGlyph } from '../../ui/TerminalGlyph'
import { useEffect, useState, type JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { DesktopPluginMenu as Menu } from '../../desktopPlugins/DesktopPluginMenu'
import { IconButton } from '../../ui/IconButton'
import { EnvironmentSetupTip } from './EnvironmentSetupTip'
import { rootLabel } from '../../../utils/viewerRoots'
import { changesByFolder } from './folderChanges'
import { sumChanges, type ChangeTotals, type FileChanges } from './sources'
import type { SummaryServices } from './summaryServices'
import { GLYPH, Row, Section } from './SummaryRows'
import { sameEnvironmentPath, type ThreadWorktreeEnvironment } from './worktreeEnvironment'

const ACTION_GLYPHS: Record<DesktopPluginProjectActionIcon, typeof Play> = {
  tool: Wrench,
  run: Play,
  debug: Bug,
  test: FlaskConical
}

const HEADER_GLYPH = { size: 14, strokeWidth: 1.75 } as const

const projectActionsCache = new WeakMap<SummaryServices['projectActions'], Map<string, DesktopPluginProjectActionsSnapshot>>()
const cachedProjectActionMaps = new Set<Map<string, DesktopPluginProjectActionsSnapshot>>()

function cachedProjectActions(
  projectActions: SummaryServices['projectActions'],
  workspacePath: string | null
): DesktopPluginProjectActionsSnapshot | null {
  if (!workspacePath) return null
  return projectActionsCache.get(projectActions)?.get(workspacePath) ?? null
}

function storeProjectActions(
  projectActions: SummaryServices['projectActions'],
  workspacePath: string,
  snapshot: DesktopPluginProjectActionsSnapshot
): void {
  let map = projectActionsCache.get(projectActions)
  if (!map) {
    map = new Map()
    projectActionsCache.set(projectActions, map)
    cachedProjectActionMaps.add(map)
  }
  map.set(workspacePath, snapshot)
}

export function clearProjectActionsCache(): void {
  for (const map of cachedProjectActionMaps) map.clear()
  cachedProjectActionMaps.clear()
}

function useProjectActions(services: SummaryServices, workspacePath: string | null): DesktopPluginProjectActionsSnapshot | null {
  const [entry, setEntry] = useState<{
    projectActions: SummaryServices['projectActions']
    workspacePath: string | null
    snapshot: DesktopPluginProjectActionsSnapshot | null
  }>(() => ({
    projectActions: services.projectActions,
    workspacePath,
    snapshot: cachedProjectActions(services.projectActions, workspacePath)
  }))

  const snapshot = entry.projectActions === services.projectActions && entry.workspacePath === workspacePath
    ? entry.snapshot
    : cachedProjectActions(services.projectActions, workspacePath)

  useEffect(() => {
    const cached = cachedProjectActions(services.projectActions, workspacePath)
    setEntry({ projectActions: services.projectActions, workspacePath, snapshot: cached })
    if (!workspacePath) return
    let active = true
    const apply = (next: DesktopPluginProjectActionsSnapshot): void => {
      storeProjectActions(services.projectActions, workspacePath, next)
      if (active) setEntry({ projectActions: services.projectActions, workspacePath, snapshot: next })
    }
    services.projectActions.list(workspacePath).then(apply, () => {})
    const dispose = services.projectActions.onChange(workspacePath, apply)
    return () => {
      active = false
      dispose()
    }
  }, [services, workspacePath])

  return snapshot
}

function useThreadWorktreeEnvironment(services: SummaryServices, threadId: string): ThreadWorktreeEnvironment | null {
  const [entry, setEntry] = useState<{
    services: SummaryServices
    threadId: string
    environment: ThreadWorktreeEnvironment | null
  }>(() => ({ services, threadId, environment: services.worktrees.environment(threadId) }))
  const environment = entry.services === services && entry.threadId === threadId
    ? entry.environment
    : services.worktrees.environment(threadId)
  useEffect(() => {
    setEntry({ services, threadId, environment: services.worktrees.environment(threadId) })
    return services.worktrees.onEnvironmentChange(threadId, (next) => setEntry({ services, threadId, environment: next }))
  }, [services, threadId])
  return environment
}

function useAgentSetupAvailable(services: SummaryServices, threadId: string): boolean {
  const [entry, setEntry] = useState<{
    services: SummaryServices
    threadId: string
    available: boolean
  }>(() => ({ services, threadId, available: services.environmentSetup.agentAvailable(threadId) }))
  const available = entry.services === services && entry.threadId === threadId
    ? entry.available
    : services.environmentSetup.agentAvailable(threadId)
  useEffect(() => {
    setEntry({ services, threadId, available: services.environmentSetup.agentAvailable(threadId) })
    return services.environmentSetup.onAgentAvailableChange(threadId, (next) => setEntry({ services, threadId, available: next }))
  }, [services, threadId])
  return available
}

function useSetupTipDismissed(services: SummaryServices): boolean {
  const [dismissed, setDismissed] = useState(() => services.environmentSetup.tipDismissed())
  useEffect(() => {
    setDismissed(services.environmentSetup.tipDismissed())
    return services.environmentSetup.onTipDismissedChange(setDismissed)
  }, [services])
  return dismissed
}

function settle(promise: Promise<unknown>): void {
  promise.catch(() => {})
}

function changeTotalsMeta(changes: ChangeTotals | undefined): JSX.Element | null {
  if (!changes || (changes.additions === 0 && changes.deletions === 0)) return null
  return (
    <>
      {changes.additions > 0 ? <span className="conversation-summary-row__added">+{changes.additions}</span> : null}
      {changes.deletions > 0 ? <span className="conversation-summary-row__removed">-{changes.deletions}</span> : null}
    </>
  )
}

function ChangesRow({ services, changes }: {
  services: SummaryServices
  changes: ChangeTotals
}): JSX.Element {
  const t = useT()
  return (
    <Row
      leading={<FileDiff {...GLYPH} />}
      label={t('summary.changes')}
      meta={changeTotalsMeta(changes)}
      onClick={() => services.navigation.openDetailPanel('changes')}
    />
  )
}

export function EnvironmentSection({ services, threadId, workspacePath, roots, changes }: {
  services: SummaryServices
  threadId: string
  workspacePath: string | null
  roots: readonly string[]
  changes: FileChanges | null
}): JSX.Element | null {
  const t = useT()
  const snapshot = useProjectActions(services, workspacePath)
  const worktree = useThreadWorktreeEnvironment(services, threadId)
  const agentSetupAvailable = useAgentSetupAvailable(services, threadId)
  const tipDismissed = useSetupTipDismissed(services)
  const multiFolder = workspacePath != null && roots.length > 1
  const folders = multiFolder && changes ? changesByFolder(changes, workspacePath, roots) : null
  const primaryChanges = folders ? folders.get(roots[0]) : changes ? sumChanges(changes.values()) : undefined
  const changesRow = primaryChanges ? <ChangesRow services={services} changes={primaryChanges} /> : null
  const folderSections = folders
    ? roots.slice(1).flatMap((root) => {
        const totals = folders.get(root)
        return totals
          ? [(
              <Section
                key={root}
                title={rootLabel(root)}
                defaultExpanded={false}
                collapsedSummary={changeTotalsMeta(totals)}
              >
                <ChangesRow services={services} changes={totals} />
              </Section>
            )]
          : []
      })
    : []
  const environment = (actions: JSX.Element | undefined, children: JSX.Element | null) => (
    <>
      {multiFolder ? (
        <Section
          sectionKey="environment-primary"
          title={rootLabel(roots[0])}
          actions={actions}
          defaultExpanded
          collapsedSummary={changeTotalsMeta(primaryChanges)}
        >
          {children}
        </Section>
      ) : (
        <Section
          sectionKey="environment"
          title={t('summary.environment')}
          actions={actions}
          collapsedSummary={changeTotalsMeta(primaryChanges)}
        >
          {children}
        </Section>
      )}
      {folderSections}
    </>
  )
  if (!snapshot || !workspacePath) {
    return changesRow || folderSections.length > 0 ? environment(undefined, changesRow) : null
  }

  const { environments } = snapshot
  const selected = worktree
    ? environments.find((environment) => sameEnvironmentPath(environment.path, worktree.environmentPath)) ?? null
    : environments.find((environment) => environment.id === snapshot.selectedEnvironmentId) ?? null
  const select = (environmentId: string | null): void => settle(worktree
    ? services.worktrees.setEnvironment({
        threadId,
        environmentPath: environments.find((environment) => environment.id === environmentId)?.path ?? null
      })
    : services.projectActions.select(workspacePath, environmentId))
  const primary = selected?.actions[0]
  const run = (environmentId: string, actionId: string): void =>
    settle(services.projectActions.run({ threadId, environmentId, actionId }))
  const addAction = (): void => settle(
    services.projectActions.promptAddAction({ workspacePath, environmentId: selected?.id })
  )

  const createEntries: MenuEntry[] = [
    { type: 'label', label: t('summary.createEnvironment') },
    ...(agentSetupAvailable ? [{
      label: t('summary.setUpWithAgent'),
      icon: <MessagesSquare {...HEADER_GLYPH} />,
      onSelect: () => settle(services.environmentSetup.setUpWithAgent({ threadId, workspacePath }))
    }] : []),
    {
      label: t('summary.setUpManually'),
      icon: <SlidersHorizontal {...HEADER_GLYPH} />,
      onSelect: () => settle(services.environmentSetup.setUpManually({ threadId, workspacePath }))
    }
  ]

  const groups: MenuEntry[][] = []
  if (environments.length === 0) {
    groups.push(createEntries)
  } else if (selected?.error) {
    groups.push([{
      label: t('summary.fixEnvironment'),
      icon: <TriangleAlert {...HEADER_GLYPH} />,
      onSelect: () => settle(services.projectActions.openSettings({ workspacePath, environmentId: selected.id }))
    }])
  } else if (selected) {
    groups.push([
      ...selected.actions.map((action) => {
        const Glyph = ACTION_GLYPHS[action.icon]
        return { label: action.name, icon: <Glyph {...HEADER_GLYPH} />, onSelect: () => run(selected.id, action.id) }
      }),
      { label: t('summary.addAction'), icon: <Plus {...HEADER_GLYPH} />, onSelect: addAction }
    ])
  }
  if (environments.length > 0) {
    groups.push([
      { type: 'label', label: t('summary.changeEnvironment') },
      {
        label: t('summary.noEnvironment'),
        checked: selected === null,
        onSelect: () => select(null)
      },
      ...environments.map((environment) => ({
        label: environment.name,
        checked: environment.id === selected?.id,
        onSelect: () => select(environment.id)
      })),
      {
        label: t('summary.environmentSettings'),
        icon: <Settings2 {...HEADER_GLYPH} />,
        onSelect: () => settle(services.projectActions.openSettings({ workspacePath, environmentId: selected?.id }))
      }
    ])
  }
  groups.push([{
    label: t('summary.openTerminal'),
    icon: <TerminalGlyph {...HEADER_GLYPH} />,
    onSelect: () => settle(services.projectActions.openTerminal({ threadId }))
  }])
  const menuItems = groups.flatMap((group, index) => (index === 0 ? group : [{ type: 'separator' as const }, ...group]))
  const PrimaryGlyph = primary ? ACTION_GLYPHS[primary.icon] : null
  const runLabel = primary ? t('summary.runAction', { action: primary.name }) : ''

  const actions = (
    <>
      {primary && PrimaryGlyph && selected ? (
        <IconButton
          size={24}
          icon={<PrimaryGlyph {...HEADER_GLYPH} />}
          label={runLabel}
          tooltipLabel={runLabel}
          onClick={() => run(selected.id, primary.id)}
        />
      ) : null}
      <Menu items={menuItems}>
        <IconButton size={24} icon={<Ellipsis {...HEADER_GLYPH} />} label={t('summary.actions')} tooltipLabel={t('summary.actions')} />
      </Menu>
    </>
  )

  const tip = environments.length === 0 && worktree && !tipDismissed ? (
    <EnvironmentSetupTip items={createEntries} onDismiss={services.environmentSetup.dismissTip} />
  ) : null

  return environment(actions, changesRow || tip ? <>{changesRow}{tip}</> : null)
}

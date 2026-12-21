import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react'
import { Archive, Brain, ChartNoAxesColumn, FolderOpen, Plus, Settings2, Trash2, Wrench, X, type LucideIcon } from 'lucide-react'
import type { MessageKey } from '../../../shared/locales'
import type { ProjectAppearance } from '../../../shared/projectAppearance'
import { CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT, CONDUCTOR_SPACE_NAME_LIMIT, isAllProjectsConductor, type ConductorScope, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { useT } from '../../contexts/LocaleContext'
import { useOwnedThread } from '../../stores/ownedThreadsStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { ProjectAppearanceButton } from '../projects/ProjectAppearanceButton'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from '../settings/SettingsGroup'
import { SettingsDialog } from '../settings/SettingsDialog'
import { SettingsPageHeader } from '../settings/SettingsPageHeader'
import { SettingsHeaderSlotContext } from '../settings/settingsHeaderSlot'
import { settingsContentContainerStyle, settingsMainStyle } from '../settings/settingsLayout'
import { SETTINGS_SURFACE_CLASS } from '../settings/settingsTypography'
import { isRemoteProject } from '../sidebar/projectThreads'
import { SIDEBAR_NAV_BORDER_INACTIVE, SIDEBAR_NAV_ICON_SLOT, SIDEBAR_NAV_ROW_OUTER } from '../sidebar/sidebarNavRowStyles'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Input, Textarea } from '../ui/Input'
import { toggleConductor } from './ConductorControls'
import { ConductorIcon } from './ConductorIcon'
import { SpaceMemorySection } from './SpaceMemorySection'
import { SpaceModelsGroup } from './SpaceModelsGroup'
import { SpaceProjectIcon, SpaceProjectPicker, type SpaceProjectOption } from './SpaceProjectPicker'
import { SpaceUsageSection } from './SpaceUsageSection'
import { confirmAndArchiveSpace, confirmAndDeleteConductor, conductorProjectId, updateConductorSpace } from './conductorThread'
import styles from './SpaceSettingsDialog.module.css'

export type SpaceSettingsSection = 'general' | 'projects' | 'memory' | 'usage' | 'advanced'

const SECTIONS: Array<{ id: SpaceSettingsSection; icon: LucideIcon; label: MessageKey; spacesOnly?: boolean }> = [
  { id: 'general', icon: Settings2, label: 'conductor.space.settings.general' },
  { id: 'projects', icon: FolderOpen, label: 'conductor.space.projects', spacesOnly: true },
  { id: 'memory', icon: Brain, label: 'conductor.space.memory', spacesOnly: true },
  { id: 'usage', icon: ChartNoAxesColumn, label: 'conductor.space.usage' },
  { id: 'advanced', icon: Wrench, label: 'conductor.space.settings.advanced' }
]

function reachable(project: WorkspaceProjectSummary): boolean {
  return !isRemoteProject(project) || project.state === 'foreground' || project.state === 'secondary'
}

function useProjectChoices(): WorkspaceProjectSummary[] {
  const projects = useWorkspaceProjectsStore((state) => state.projects)
  const chat = useWorkspaceProjectsStore((state) => state.chat)
  return useMemo(() => [...(chat ? [chat] : []), ...projects], [projects, chat])
}

export function SpaceSettingsDialog({ record: initial, section: initialSection = 'general', onClose }: {
  record: OwnedThreadRecord
  section?: SpaceSettingsSection
  onClose: () => void
}): JSX.Element | null {
  const t = useT()
  const record = useOwnedThread(initial.threadId)
  const [section, setSection] = useState<SpaceSettingsSection>(initialSection)
  const [headerSlot, setHeaderSlotRef] = useState<HTMLDivElement | null>(null)
  const [footerSlot, setFooterSlot] = useState<HTMLDivElement | null>(null)
  useEffect(() => { if (!record) onClose() }, [record, onClose])
  if (!record) return null
  const allProjects = isAllProjectsConductor(record)
  const scope = record.scope ?? { name: record.title, projectIds: [] }
  const save = (patch: Partial<ConductorScope>): void => { void updateConductorSpace(record, patch) }
  const title = t('conductor.space.editTitle')

  return (
    <SettingsDialog
      label={title}
      onClose={onClose}
      navigation={(
        <div className={styles.navigation}>
          <h2 className="dotcraft-settings-nav-title">{title}</h2>
          <nav aria-label={title} className={styles.nav}>
            {SECTIONS.filter((item) => !allProjects || !item.spacesOnly).map((item) => (
              <NavItem key={item.id} icon={item.icon} label={t(item.label)} active={section === item.id} onSelect={() => setSection(item.id)} />
            ))}
          </nav>
        </div>
      )}
    >
      <div className="dotcraft-settings-page__header dc-scrollbar-stable">
        <div ref={setHeaderSlotRef} className={`${SETTINGS_SURFACE_CLASS} dotcraft-settings-page__header-slot`} style={settingsContentContainerStyle()} />
      </div>
      <main className="dc-scrollbar-stable" style={settingsMainStyle()}>
        <div className={SETTINGS_SURFACE_CLASS} style={settingsContentContainerStyle()}>
          {headerSlot && (
            <SettingsHeaderSlotContext.Provider value={headerSlot}>
              <div className={styles.page}>
                {section === 'general' && <GeneralSection record={record} scope={scope} save={save} onClose={onClose} />}
                {section === 'projects' && <ProjectsSection scope={scope} save={save} />}
                {section === 'memory' && <SpaceMemorySection record={record} footer={footerSlot} />}
                {section === 'usage' && <SpaceUsageSection record={record} onOpenChat={onClose} />}
                {section === 'advanced' && <AdvancedSection record={record} />}
              </div>
            </SettingsHeaderSlotContext.Provider>
          )}
        </div>
      </main>
      <div className={`dc-scrollbar-stable ${styles.footer}`}>
        <div ref={setFooterSlot} className={SETTINGS_SURFACE_CLASS} style={settingsContentContainerStyle()} />
      </div>
    </SettingsDialog>
  )
}

function NavItem({ icon: Icon, label, active, onSelect }: { icon: LucideIcon; label: string; active: boolean; onSelect: () => void }): JSX.Element {
  return (
    <button
      type="button"
      className="dotcraft-sidebar-nav-button dotcraft-sidebar-row-radius"
      style={NAV_ROW_STYLE}
      aria-current={active ? 'page' : undefined}
      data-active={active ? 'true' : undefined}
      onClick={onSelect}
    >
      <span style={SIDEBAR_NAV_ICON_SLOT}><Icon size={16} strokeWidth={2} aria-hidden="true" /></span>
      <span className={styles.navLabel}>{label}</span>
    </button>
  )
}

const NAV_ROW_STYLE: CSSProperties = { ...SIDEBAR_NAV_ROW_OUTER, ...SIDEBAR_NAV_BORDER_INACTIVE }

function GeneralSection({ record, scope, save, onClose }: {
  record: OwnedThreadRecord
  scope: ConductorScope
  save: (patch: Partial<ConductorScope>) => void
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const allProjects = isAllProjectsConductor(record)
  const instructionsId = useId()
  const [name, setName] = useState(scope.name)
  const [instructions, setInstructions] = useState(scope.instructions ?? '')
  useEffect(() => setName(scope.name), [scope.name])
  useEffect(() => setInstructions(scope.instructions ?? ''), [scope.instructions])
  const commitName = (): void => {
    const next = name.trim()
    if (!next) setName(scope.name)
    else if (next !== scope.name) save({ name: next })
  }
  const commitInstructions = (): void => {
    const next = instructions.trim()
    if (next !== (scope.instructions ?? '')) save({ instructions: next || undefined })
  }
  return (
    <>
      <SettingsPageHeader title={t(allProjects ? 'conductor.space.allProjects' : 'conductor.space.settings.general')} />
      <SettingsGroup>
        {!allProjects && (
          <SettingsRow
            label={t('conductor.space.settings.nameAndIcon')}
            controlMinWidth={260}
            control={(
              <div className={`dc-input-with-action ${styles.nameField}`}>
                <ProjectAppearanceButton
                  appearance={scope.appearance ?? null}
                  projectName={scope.name}
                  fallback={<ConductorIcon size={16} strokeWidth={2} aria-hidden />}
                  onChange={(appearance: ProjectAppearance | null) => save({ appearance: appearance ?? undefined })}
                />
                <Input
                  bare
                  className="dc-input-with-action__input"
                  value={name}
                  maxLength={CONDUCTOR_SPACE_NAME_LIMIT}
                  aria-label={t('conductor.space.name')}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={commitName}
                  onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
                />
              </div>
            )}
          />
        )}
        <SettingsRow
          orientation="block"
          htmlFor={instructionsId}
          label={t('conductor.space.instructions')}
          description={t('conductor.space.settings.instructionsHint')}
          control={(
            <div className={styles.instructions}>
              <Textarea
                id={instructionsId}
                value={instructions}
                rows={5}
                maxLength={CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT}
                placeholder={t('conductor.space.instructionsPlaceholder')}
                onChange={(event) => setInstructions(event.target.value)}
                onBlur={commitInstructions}
              />
              <span className={styles.count}>{instructions.length.toLocaleString()} / {CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT.toLocaleString()}</span>
            </div>
          )}
        />
      </SettingsGroup>
      <SpaceModelsGroup record={record} scope={scope} />
      {!allProjects && (
        <SettingsGroup>
          <SettingsRow
            label={t('conductor.space.settings.archive')}
            control={(
              <Button size="sm" iconLeft={<Archive size={14} aria-hidden />} onClick={() => {
                void confirmAndArchiveSpace(record).then((archived) => { if (archived) onClose() })
              }}>
                {t('conductor.space.archive')}
              </Button>
            )}
          />
        </SettingsGroup>
      )}
      <SettingsGroup title={t('conductor.space.settings.danger')}>
        <SettingsRow
          label={t(allProjects ? 'conductor.space.settings.deleteChat' : 'conductor.space.settings.delete')}
          description={t('conductor.space.settings.deleteHint')}
          control={(
            <Button variant="danger" size="sm" iconLeft={<Trash2 size={14} aria-hidden />} onClick={() => {
              void confirmAndDeleteConductor(record).then((deleted) => { if (deleted) onClose() })
            }}>
              {t('conductor.space.settings.deleteAction')}
            </Button>
          )}
        />
      </SettingsGroup>
    </>
  )
}

function AdvancedSection({ record }: { record: OwnedThreadRecord }): JSX.Element {
  const t = useT()
  return (
    <>
      <SettingsPageHeader title={t('conductor.space.settings.advanced')} />
      <SettingsGroup>
        <SettingsRow
          label={t('conductor.space.settings.pause')}
          description={t('conductor.space.settings.pauseHint')}
          control={<Button size="sm" onClick={() => toggleConductor(record)}>{t(record.paused ? 'conductor.resume' : 'conductor.pause')}</Button>}
        />
      </SettingsGroup>
    </>
  )
}

function projectDescription(project: WorkspaceProjectSummary, chat: WorkspaceProjectSummary | null): string | undefined {
  if (project === chat) return undefined
  return project.remote?.displayPath ?? project.remote?.serverName ?? project.primaryFolder ?? project.path
}

function ProjectsSection({ scope, save }: { scope: ConductorScope; save: (patch: Partial<ConductorScope>) => void }): JSX.Element {
  const t = useT()
  const choices = useProjectChoices()
  const chat = useWorkspaceProjectsStore((state) => state.chat)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const byId = new Map(choices.map((project) => [conductorProjectId(project), project]))
  const included = scope.projectIds.map((id) => ({ id, project: byId.get(id) }))
  const addable = choices.filter((project) => reachable(project) && !scope.projectIds.includes(conductorProjectId(project)))
  const nameOf = (project: WorkspaceProjectSummary): string => project === chat ? t('conductor.space.chats') : project.name
  const order = choices.map(conductorProjectId)
  const options: SpaceProjectOption[] = addable.map((project) => ({
    id: conductorProjectId(project),
    project,
    label: nameOf(project),
    description: projectDescription(project, chat),
    isChat: project === chat
  }))

  return (
    <>
      <SettingsPageHeader
        title={t('conductor.space.projects')}
        description={t('conductor.space.settings.projectsHint')}
        action={(
          <Button
            ref={addButtonRef}
            size="sm"
            iconLeft={<Plus size={14} aria-hidden />}
            disabled={options.length === 0}
            aria-haspopup="menu"
            aria-expanded={pickerOpen && options.length > 0}
            onClick={() => setPickerOpen((open) => !open)}
          >
            {t('conductor.space.settings.add')}
          </Button>
        )}
      />
      <SettingsGroup>
        {included.length === 0
          ? <SettingsEmptyRow>{t('conductor.space.settings.noProjects')}</SettingsEmptyRow>
          : included.map(({ id, project }) => (
            <SettingsRow
              key={id}
              label={(
                <span className={styles.projectLabel}>
                  {project && (
                    <span className={styles.projectGlyph} aria-hidden="true">
                      <SpaceProjectIcon project={project} isChat={project === chat} cold={!reachable(project)} />
                    </span>
                  )}
                  {project ? nameOf(project) : id}
                </span>
              )}
              description={project ? projectDescription(project, chat) : undefined}
              control={(
                <IconButton
                  icon={<X size={14} aria-hidden />}
                  label={t('conductor.space.settings.remove')}
                  tooltipLabel={t('conductor.space.settings.remove')}
                  size={28}
                  radius={6}
                  onClick={() => save({ projectIds: scope.projectIds.filter((candidate) => candidate !== id) })}
                />
              )}
            />
          ))}
        {pickerOpen && options.length > 0 && (
          <SpaceProjectPicker
            options={options}
            triggerRef={addButtonRef}
            onClose={() => setPickerOpen(false)}
            onSelect={(option) => {
              setPickerOpen(false)
              const ids = [...scope.projectIds, option.id]
              save({ projectIds: ids.sort((a, b) => order.indexOf(a) - order.indexOf(b)) })
            }}
          />
        )}
      </SettingsGroup>
    </>
  )
}

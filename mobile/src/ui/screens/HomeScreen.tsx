import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Animated, { useAnimatedRef, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ComputerProvider, useAppUpdate, useComputerLink, useComputerSelector, useMobileSelector, useSession } from '../../app-state/SessionContext'
import { needsYou } from '../../core/chatState'
import { EMPTY_DRAFT } from '../../core/draft'
import { chatListState } from '../../core/listSelection'
import { shallowEqual } from '../../core/selection'
import {
  chatsProject,
  computerStatus,
  directChats,
  folderProjects,
  isReachable,
  previewChats,
  projectById,
  projectsByRecentUse,
  recentChats,
  runningChats,
  stateOf,
  type ComputerStatus,
} from '../../core/state'
import { useI18n } from '../../i18n'
import { hasUpdateDock, UPDATE_DOCK_HEIGHT, UpdateDock } from '../AppUpdate'
import { Icon } from '../icons'
import { animateLayout, CompactComposer, NewChatPane, useProjectStart } from '../chat/NewChat'
import { Screen, ScrollArea } from '../layout'
import { Mascot, MascotNote, MascotTransition, type MascotMoment } from '../mascot/Mascot'
import { MenuRow, PopoverMenu } from '../Menu'
import type { MascotPerch } from '../RefreshScrollView'
import { Notice, PhoneButton, ReadOnlyNotice, RoundIconButton, Section, Txt, useStatusLabel } from '../parts'
import { ChatRow, chatTitle, ProjectRow, projectTitle } from '../rows'
import { metrics, type, useTheme } from '../theme'
import { useAddComputer } from './SettingsScreen'

const STATUS_HEIGHT = 18

function computerMoment(status: ComputerStatus, waiting: number): MascotMoment {
  if (status === 'offline' || status === 'access-off') return 'asleep'
  if (status === 'connecting') return 'look-around'
  return waiting > 0 ? 'question' : 'idle'
}

export function chatHref(computerId: string, key: string, sent = false) {
  const index = key.indexOf(':')
  const params = { computerId, projectId: key.slice(0, index), threadId: key.slice(index + 1) }
  return {
    pathname: '/chat/[computerId]/[projectId]/[threadId]' as const,
    params: sent ? { ...params, sent: '1' } : params,
  }
}

export function projectHref(computerId: string, projectId: string, compose = false) {
  const params = { computerId, projectId }
  return { pathname: '/project/[computerId]/[projectId]' as const, params: compose ? { ...params, compose: '1' } : params }
}

function statusTone(status: ComputerStatus, colors: ReturnType<typeof useTheme>['colors']): string {
  if (status === 'online') return colors.success
  return status === 'connecting' ? colors.accent : colors.textDimmed
}

function HeaderStatus({ status }: { status: ComputerStatus }) {
  const label = useStatusLabel()
  const online = status === 'online'
  const [named, setNamed] = useState(status)
  if (!online && named !== status) setNamed(status)
  const shown = useSharedValue(online ? 0 : 1)
  useEffect(() => {
    shown.set(withTiming(online ? 0 : 1, { duration: 200 }))
  }, [online, shown])
  const style = useAnimatedStyle(() => ({ height: STATUS_HEIGHT * shown.get(), opacity: shown.get() }))
  return (
    <Animated.View style={style} accessibilityElementsHidden={online} importantForAccessibility={online ? 'no-hide-descendants' : 'auto'}>
      <View style={styles.statusFloat}>
        <Txt variant="meta" tone="secondary" numberOfLines={1}>
          {label(named)}
        </Txt>
      </View>
    </Animated.View>
  )
}

function ComputerChip({ id, selected }: { id: string; selected: boolean }) {
  const session = useSession()
  const { colors } = useTheme()
  const statusLabel = useStatusLabel()
  const computer = useMobileSelector((state) => {
    const entry = state.computers[id]
    return entry ? { name: entry.computer.name, status: computerStatus(entry) } : null
  }, shallowEqual)
  if (!computer) return null
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${computer.name}, ${statusLabel(computer.status)}`}
      accessibilityState={{ selected }}
      onPress={() => session.select(id)}
      style={({ pressed }) => [
        styles.chip,
        selected && { backgroundColor: colors.bgSecondary, borderColor: colors.borderDefault },
        pressed && { backgroundColor: colors.roundFill },
      ]}
    >
      <View>
        <Icon name="monitor" size={16} color={colors.textSecondary} strokeWidth={1.8} />
        <View style={[styles.dot, { backgroundColor: statusTone(computer.status, colors), borderColor: selected ? colors.bgSecondary : colors.surface }]} />
      </View>
      <Txt numberOfLines={1} tone={selected ? undefined : 'secondary'}>
        {computer.name}
      </Txt>
    </Pressable>
  )
}

function ComputerChips() {
  const order = useMobileSelector((state) => state.order)
  const selected = useMobileSelector((state) => state.selected)
  if (order.length === 0) return null
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={styles.chips}>
      {order.map((id) => (
        <ComputerChip key={id} id={id} selected={id === selected} />
      ))}
    </ScrollView>
  )
}

function IdentityChanged() {
  const session = useSession()
  const { t } = useI18n()
  const computer = useComputerSelector((state) => state.computer)
  return (
    <View style={styles.identity}>
      <View>
        <MascotNote moment="wary">{t('identity.note', { computer: computer.name })}</MascotNote>
      </View>
      <PhoneButton variant="danger" onPress={() => void session.removeComputer(computer.id)}>
        {t('identity.remove', { computer: computer.name })}
      </PhoneButton>
    </View>
  )
}

function RevokedNotice() {
  const revokedBy = useMobileSelector((state) => state.revokedBy)
  const session = useSession()
  const { t } = useI18n()
  if (!revokedBy) return null
  return (
    <Notice
      icon="info"
      style={styles.notice}
      action={
        <PhoneButton variant="outline" compact onPress={() => session.acknowledgeRevoked()}>
          {t('common.close')}
        </PhoneButton>
      }
    >
      {t('pair.revoked', { computer: revokedBy })}
    </Notice>
  )
}

export function HomeScreen() {
  const selected = useMobileSelector((state) => state.selected)
  if (!selected) return <Screen>{null}</Screen>
  return (
    <ComputerProvider computerId={selected}>
      <ComputerHome />
    </ComputerProvider>
  )
}

function ComputerHome() {
  const state = useComputerSelector(chatListState, shallowEqual)
  const [computerId, setComputerId] = useState(state.computer.id)
  const router = useRouter()
  const { t } = useI18n()
  const { colors } = useTheme()
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [rowHeight, setRowHeight] = useState(0)
  const [composing, setComposing] = useState<string | null>(null)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const perchRef = useAnimatedRef<View>()
  const mascotShown = useSharedValue(1)
  const perch = useMemo(() => ({ ref: perchRef, shown: mascotShown }), [perchRef, mascotShown])
  const mascotStyle = useAnimatedStyle(() => ({ opacity: mascotShown.get() }))
  const insets = useSafeAreaInsets()
  const addComputer = useAddComputer()
  const docked = hasUpdateDock(useAppUpdate().state) && !searching
  const computer = state.computer
  const status = computerStatus(state)
  const visible = useMemo(() => runningChats(state), [state])
  const defaultChats = useMemo(() => chatsProject(state), [state])
  const waiting = visible.filter((chat) => needsYou(stateOf(chat))).length
  const collapse = useCallback(() => {
    animateLayout()
    setComposing(null)
  }, [])
  useProjectStart(composing)
  useProjectStart(defaultChats && defaultChats.id !== composing ? defaultChats.id : null)

  if (computerId !== computer.id) {
    setComputerId(computer.id)
    setQuery('')
    setSearching(false)
    setMenuOpen(false)
    setComposing(null)
    setDraft(EMPTY_DRAFT)
  }

  const menuLabel = t('home.menu')
  const lastProject = projectsByRecentUse(state)[0]
  const canStart = status === 'online' && Boolean(lastProject)
  const closeSearch = () => {
    setSearching(false)
    setQuery('')
  }

  return (
    <Screen>
      <View
        onLayout={({ nativeEvent }) => setRowHeight(nativeEvent.layout.height)}
        style={[styles.top, { backgroundColor: colors.surface }]}
      >
        {searching ? (
          <View style={styles.searchRow}>
            <View style={[styles.search, { borderColor: colors.borderDefault, backgroundColor: colors.bgSecondary }]}>
              <Icon name="search" size={18} color={colors.textSecondary} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                autoFocus
                placeholder={t('home.search')}
                placeholderTextColor={colors.textDimmed}
                accessibilityLabel={t('home.search')}
                returnKeyType="search"
                autoCorrect={false}
                style={[type.text, styles.searchInput, { color: colors.textPrimary }]}
              />
            </View>
            <RoundIconButton label={t('common.close')} icon="x" onPress={closeSearch} />
          </View>
        ) : (
          <>
            {composing ? (
              <View style={styles.backButton}>
                <RoundIconButton label={t('common.back')} icon="chevronLeft" onPress={collapse} />
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={menuLabel}
              accessibilityState={{ expanded: menuOpen }}
              style={({ pressed }) => [styles.computer, pressed && styles.pressed]}
              onPress={() => setMenuOpen(true)}
            >
              <Animated.View ref={perchRef} style={[styles.avatar, mascotStyle]}>
                <Mascot moment={computerMoment(status, waiting)} size={40} />
              </Animated.View>
              <View style={styles.computerText}>
                <View style={styles.titleRow}>
                  <Txt numberOfLines={1} style={styles.computerName}>
                    DotCraft
                  </Txt>
                  <Icon name="chevronDown" size={16} color={colors.textSecondary} strokeWidth={2} />
                </View>
                <HeaderStatus status={status} />
              </View>
            </Pressable>
            <View style={styles.searchButton}>
              <RoundIconButton
                label={t('home.search')}
                icon="search"
                onPress={() => {
                  setComposing(null)
                  setSearching(true)
                }}
              />
            </View>
          </>
        )}
      </View>
      {searching || composing ? null : <ComputerChips />}
      {composing ? (
        <NewChatPane
          key={composing}
          projectId={composing}
          draft={draft}
          onDraft={setDraft}
          onPickProject={setComposing}
          onCollapse={collapse}
          onCreated={(key) => {
            setComposing(null)
            router.push(chatHref(computer.id, key, true))
          }}
        />
      ) : (
        <>
          <HomeLists key={computer.id} query={query} covered={docked ? UPDATE_DOCK_HEIGHT : 0} perch={searching ? undefined : perch} />
          {docked ? <UpdateDock /> : null}
          <CompactComposer
            draft={draft}
            disabled={!canStart}
            docked={docked}
            onPress={() => {
              if (!lastProject) return
              animateLayout()
              setComposing(lastProject.id)
            }}
          />
        </>
      )}
      <PopoverMenu visible={menuOpen} label={menuLabel} anchor={{ top: insets.top + rowHeight }} onClose={() => setMenuOpen(false)}>
        <MenuRow
          icon="plus"
          label={t('settings.addComputer')}
          onPress={() => {
            setMenuOpen(false)
            addComputer()
          }}
        />
        <MenuRow
          icon="settings"
          label={t('common.settings')}
          onPress={() => {
            setMenuOpen(false)
            router.push('/settings')
          }}
        />
      </PopoverMenu>
    </Screen>
  )
}

function HomeLists({ query, covered, perch }: { query: string; covered: number; perch?: MascotPerch }) {
  const state = useComputerSelector(chatListState, shallowEqual)
  const link = useComputerLink()
  useFocusEffect(
    useCallback(() => {
      link.browseChats(true)
      return () => link.browseChats(false)
    }, [link]),
  )
  const router = useRouter()
  const { t } = useI18n()
  const { colors } = useTheme()
  const [chatsExpanded, setChatsExpanded] = useState(false)
  const computer = state.computer
  const status = computerStatus(state)
  const live = isReachable(status)
  const projects = useMemo(() => folderProjects(state), [state])
  const chats = useMemo(() => directChats(state), [state])
  const preview = useMemo(() => previewChats(chats), [chats])
  const shownChats = chatsExpanded ? chats : preview
  const hasMoreChats = chats.length > preview.length
  const recent = useMemo(() => recentChats(state), [state])
  const trimmed = query.trim().toLowerCase()
  const untitled = t('chat.untitled')
  const results = trimmed ? runningChats(state).filter((chat) => chatTitle(chat, untitled).toLowerCase().includes(trimmed)) : []
  const nameOf = (projectId: string) => {
    const project = projectById(state, projectId)
    return project && !project.isChats ? projectTitle(project, t) : null
  }
  const openChat = (key: string) => router.push(chatHref(computer.id, key))

  return (
    <ScrollArea covered={covered} refreshable perch={perch}>
      <RevokedNotice />
      {status === 'access-off' ? <ReadOnlyNotice status={status} computer={computer.name} style={styles.notice} /> : null}
      <View style={styles.lists}>
        {state.identityChanged ? (
          <IdentityChanged />
        ) : state.syncing ? (
          <MascotTransition line={t('home.catchingUp', { computer: computer.name })} />
        ) : trimmed ? (
          <Section title={t('home.results')} grow>
            {results.length > 0 ? (
              results.map((chat) => (
                <ChatRow key={chat.key} chat={chat} live={live} projectName={nameOf(chat.projectId)} onPress={() => openChat(chat.key)} />
              ))
            ) : (
              <MascotNote moment="curious">{t('home.noResults', { query: query.trim() })}</MascotNote>
            )}
          </Section>
        ) : (
          <>
            {projects.length > 0 ? (
              <Section title={t('home.projects')}>
                {projects.map((project) => (
                  <ProjectRow key={project.id} project={project} onPress={() => router.push(projectHref(computer.id, project.id))} />
                ))}
              </Section>
            ) : null}
            {chats.length > 0 ? (
              <Section title={t('project.chats')}>
                {shownChats.map((chat) => (
                  <ChatRow key={chat.key} chat={chat} live={live} projectName={null} onPress={() => openChat(chat.key)} />
                ))}
                {hasMoreChats ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: chatsExpanded }}
                    onPress={() => {
                      animateLayout()
                      setChatsExpanded((open) => !open)
                    }}
                    style={({ pressed }) => [styles.moreButton, pressed && { backgroundColor: colors.bgTertiary }]}
                  >
                    <Txt variant="meta" tone="secondary" style={styles.moreLabel}>
                      {t(chatsExpanded ? 'home.showLess' : 'home.showMore')}
                    </Txt>
                    <View style={chatsExpanded ? styles.rotated : undefined}>
                      <Icon name="chevronDown" size={16} color={colors.textSecondary} />
                    </View>
                  </Pressable>
                ) : null}
              </Section>
            ) : null}
            {recent.length > 0 ? (
              <Section title={t('home.recent')}>
                {recent.map((chat) => (
                  <ChatRow key={chat.key} chat={chat} live={live} projectName={nameOf(chat.projectId)} onPress={() => openChat(chat.key)} />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </View>
    </ScrollArea>
  )
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 64,
    paddingVertical: 8,
    paddingHorizontal: metrics.gutter + 52,
  },
  backButton: { position: 'absolute', left: metrics.gutter },
  searchButton: { position: 'absolute', right: metrics.gutter },
  searchRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: -52 },
  pressed: { opacity: 0.6 },
  computer: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: metrics.heroRadius,
  },
  avatar: { marginLeft: -4, transform: [{ translateY: -3 }] },
  computerText: { flexShrink: 1, minWidth: 0, gap: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  computerName: { fontWeight: '600' },
  statusFloat: { position: 'absolute', left: 0, top: 0, width: 220 },
  notice: { marginTop: 8 },
  chipRow: { flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: metrics.gutter, paddingBottom: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 36,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: metrics.pill,
  },
  dot: { position: 'absolute', right: -3, bottom: -2, width: 9, height: 9, borderWidth: 1.5, borderRadius: 5 },
  identity: { flexGrow: 1, justifyContent: 'center', gap: 16, paddingBottom: 48 },
  lists: { flexGrow: 1, marginTop: -12 },
  search: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: metrics.touch,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: metrics.pill,
  },
  searchInput: { flex: 1, minWidth: 0, padding: 0, outlineWidth: 0 },
  moreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    minHeight: 36,
    marginHorizontal: -8,
    paddingHorizontal: 8,
    borderRadius: metrics.rowRadius,
  },
  moreLabel: { fontWeight: '500' },
  rotated: { transform: [{ rotate: '180deg' }] },
})

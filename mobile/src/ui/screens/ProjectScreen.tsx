import { useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useComputerSelector } from '../../app-state/SessionContext'
import { EMPTY_DRAFT } from '../../core/draft'
import { chatListState } from '../../core/listSelection'
import { shallowEqual } from '../../core/selection'
import { computerStatus, projectById, projectChats } from '../../core/state'
import { useI18n } from '../../i18n'
import { BAR_HEIGHT, ChatBar } from '../chat/ChatBar'
import { animateLayout, CompactComposer, NewChatPane, useProjectStart } from '../chat/NewChat'
import { Screen } from '../layout'
import { MascotNote, MascotTransition } from '../mascot/Mascot'
import { Section } from '../parts'
import { RefreshScrollView } from '../RefreshScrollView'
import { ChatRow, projectTitle } from '../rows'
import { metrics } from '../theme'
import { chatHref } from './HomeScreen'

export function ProjectScreen({ projectId, compose = false }: { projectId: string; compose?: boolean }) {
  const state = useComputerSelector(chatListState, shallowEqual)
  const router = useRouter()
  const { t } = useI18n()
  const [composing, setComposing] = useState(compose)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const project = projectById(state, projectId)
  const phase = state.phases[projectId]
  const chats = useMemo(() => projectChats(state, projectId), [state, projectId])
  const computer = state.computer
  const status = computerStatus(state)
  const online = status === 'online'
  const needsStart = useProjectStart(projectId)
  const collapse = useCallback(() => {
    animateLayout()
    setComposing(false)
  }, [])

  if (!project) return <Screen>{null}</Screen>
  const projectName = projectTitle(project, t)
  const leaveNewChat = compose ? () => router.back() : collapse
  const bar = <ChatBar title={projectName} place={computer.name} status={status} onBack={composing ? leaveNewChat : () => router.back()} />

  if (composing) {
    return (
      <Screen>
        <NewChatPane
          key={projectId}
          projectId={projectId}
          draft={draft}
          overlay={bar}
          onDraft={setDraft}
          onPickProject={(id) => router.setParams({ projectId: id })}
          onCollapse={leaveNewChat}
          onCreated={(key) => router.replace(chatHref(computer.id, key, true))}
        />
      </Screen>
    )
  }

  return (
    <Screen>
      <View style={styles.fill}>
        {needsStart || phase === 'starting' ? (
          <MascotTransition line={t('project.starting', { project: projectName })} />
        ) : phase === 'cantStart' ? (
          <MascotNote moment="asleep">{t('project.cantStart', { computer: computer.name, project: projectName })}</MascotNote>
        ) : (
          <RefreshScrollView top={BAR_HEIGHT + 4} style={styles.fill} contentContainerStyle={chats.length > 0 ? styles.list : styles.empty}>
            {chats.length > 0 ? (
              <Section title={t('home.recent')} grow>
                {chats.map((chat) => (
                  <ChatRow key={chat.key} chat={chat} live={online} projectName={null} onPress={() => router.push(chatHref(computer.id, chat.key))} />
                ))}
              </Section>
            ) : (
              <MascotNote moment="greeting">
                {project.running
                  ? t('newChat.runsOn', { computer: computer.name, project: projectName })
                  : t('newChat.startsOn', { computer: computer.name, project: projectName })}
              </MascotNote>
            )}
          </RefreshScrollView>
        )}
        {bar}
      </View>
      <CompactComposer
        draft={draft}
        disabled={!online || phase === 'cantStart'}
        onPress={() => {
          animateLayout()
          setComposing(true)
        }}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  empty: { flexGrow: 1, paddingHorizontal: metrics.gutter },
  list: { flexGrow: 1, paddingTop: BAR_HEIGHT + 20, paddingHorizontal: metrics.gutter, paddingBottom: 16 },
})

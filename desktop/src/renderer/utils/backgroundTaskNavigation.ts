import type { DesktopPluginBackgroundTaskPresenter } from '@dotcraft/plugin'
import { requestToolCallReveal } from '../stores/toolCallRevealStore'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { getDesktopPluginBackgroundTaskPresenter } from '../plugins/desktopPluginBackgroundTasks'
import { customBackgroundTaskKind } from './visibleUserMessage'
import { normalizeLocale, translate } from '../../shared/locales'
import { openWebLink } from './webLinks'
import { openSubAgent } from './subAgentNavigation'
import { openThread } from '../components/sidebar/projectConnectionActions'

export type BackgroundTaskKind = 'terminal' | 'subagent' | 'workflow' | 'thread' | 'pullRequest' | `task:${string}`

export function canOpenBackgroundTask(
  kind: BackgroundTaskKind,
  taskId: string | undefined,
  presenter?: DesktopPluginBackgroundTaskPresenter
): boolean {
  if (!taskId) return false
  const customKind = customBackgroundTaskKind(kind)
  if (!customKind) return true
  const resolved = presenter ?? getDesktopPluginBackgroundTaskPresenter(customKind)
  return typeof resolved?.open === 'function'
}

export function openBackgroundTask(
  threadId: string,
  kind: BackgroundTaskKind,
  taskId: string,
  workflowTabLabel: string,
  subAgentThreadId?: string,
  meta?: { label?: string; status?: string; presenter?: DesktopPluginBackgroundTaskPresenter }
): void {
  const customKind = customBackgroundTaskKind(kind)
  if (customKind) {
    const presenter = meta?.presenter ?? getDesktopPluginBackgroundTaskPresenter(customKind)
    if (presenter?.open) {
      const reportOpenError = (error: unknown): void => {
        console.error(`Background task presenter for "${customKind}" failed to open task:`, error)
      }
      try {
        void Promise.resolve(presenter.open({
          threadId,
          kind: customKind,
          taskId,
          label: meta?.label ?? '',
          status: meta?.status
        })).catch(reportOpenError)
      } catch (error) {
        reportOpenError(error)
      }
    }
    return
  }
  if (kind === 'workflow') {
    const tabId = useDetailPanelStore.getState().openWorkflow({ threadId, runId: taskId, initialLabel: workflowTabLabel })
    useDetailPanelStore.getState().setActiveViewerTab(tabId)
    return
  }
  if (kind === 'thread') {
    void openThread(taskId)
    return
  }
  if (kind === 'pullRequest') {
    void openWebLink({ url: taskId, destination: 'systemBrowser', threadId, t: (key) => translate(normalizeLocale(document.documentElement.lang), key) })
    return
  }
  if (kind === 'subagent') {
    if (subAgentThreadId) openSubAgent(threadId, subAgentThreadId)
    else requestToolCallReveal(threadId, { agentPath: taskId })
    return
  }
  requestToolCallReveal(threadId, { terminalSessionId: taskId })
}

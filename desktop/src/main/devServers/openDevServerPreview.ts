import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import { matchesPreviewUrl } from '../../shared/devServers'
import { BROWSER_USE_OPEN_CHANNEL, type BrowserUseOpenPayload } from '../../shared/viewer/types'
import { normalizeWorkspaceProjectKey } from '../../shared/workspaceProjectKey'
import { viewerBrowserManager, type ViewerBrowserManager } from '../viewerBrowser'

export async function openDevServerPreview(
  owner: BrowserWindow,
  projectKey: string,
  workspacePath: string,
  preview: { threadId: string; name: string; url: string },
  browser: Pick<ViewerBrowserManager, 'listAutomationTargetTabs' | 'createTab' | 'getTabWebContents' | 'navigate'> = viewerBrowserManager
): Promise<void> {
  if (owner.isDestroyed() || owner.webContents.isDestroyed()) return
  const scope = { projectKey: normalizeWorkspaceProjectKey(projectKey), threadId: preview.threadId }
  if (!scope.projectKey || !scope.threadId || !workspacePath) return

  const existing = browser.listAutomationTargetTabs(owner, scope.threadId, scope.projectKey)
    .find(tab => matchesPreviewUrl(tab.currentUrl, preview.url))
  const tabId = existing?.tabId ?? randomUUID()
  const browserStorageId = existing?.browserStorageId ?? `browser:${randomUUID()}`
  const payload: BrowserUseOpenPayload = {
    ...scope,
    tabId,
    browserStorageId,
    initialUrl: existing?.currentUrl || preview.url,
    title: preview.name,
    focusMode: 'none',
    ...(existing ? { reuseByUrl: true } : {})
  }
  owner.webContents.send(BROWSER_USE_OPEN_CHANNEL, payload)

  if (!existing || existing.suspended) {
    await browser.createTab(owner, {
      ...scope,
      tabId,
      workspacePath,
      browserStorageId,
      initialUrl: preview.url
    })
    return
  }
  const page = browser.getTabWebContents(owner, existing.tabId)
  if (page && !matchesPreviewUrl(page.getURL(), preview.url)) {
    await browser.navigate(owner, { tabId: existing.tabId, url: preview.url })
  }
}

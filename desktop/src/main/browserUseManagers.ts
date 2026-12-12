import type { BrowserWindow } from 'electron'
import { BrowserUseManager, browserUseManager, type BrowserUseImageResult } from './browserUseManager'
import { notifyExtensionTurnEnded } from './browserUseExtensionBackends'
import { readBrowserTurnNotification } from './browserTabLifecycle'

type PrepareParams = Parameters<BrowserUseManager['prepareNodeRepl']>[1]

export class BrowserUseRuntime {
  constructor(
    private readonly manager: BrowserUseManager,
    private readonly notifyExtensions: typeof notifyExtensionTurnEnded = notifyExtensionTurnEnded
  ) {}

  async prepareNodeRepl(owner: BrowserWindow, params: PrepareParams): Promise<{
    display: (imageLike: unknown) => Promise<void>
    collect: () => { images: BrowserUseImageResult[]; logs: string[] }
    finish: () => void
  }> {
    return await this.manager.prepareNodeRepl(owner, params)
  }

  abortEvaluation(threadId: string, evaluationId?: string): { ok: boolean } {
    return this.manager.abortEvaluation(threadId, evaluationId)
  }

  reset(threadId: string, options?: { preserveTabs?: boolean }): { ok: boolean } {
    return this.manager.reset(threadId, options)
  }

  handleTurnNotification(
    method: string,
    params: unknown,
    workspacePath?: string,
    options: { isSubagent?: boolean } = {}
  ): ReturnType<BrowserUseManager['handleTurnNotification']> {
    const parsed = readBrowserTurnNotification(method, params)
    const isSubagent = options.isSubagent === true || (parsed ? this.manager.isSubagentThread(parsed.threadId) : false)
    const turn = this.manager.handleTurnNotification(method, params, workspacePath)
    if (turn?.terminal) void this.notifyExtensions(turn.threadId, turn.turnId, isSubagent)
    return turn
  }

  async handleBrowserUseElicitation(threadId: string, request: unknown): Promise<Record<string, unknown>> {
    return await this.manager.handleBrowserUseElicitation(threadId, request)
  }
}

export const browserUseManagers = new BrowserUseRuntime(browserUseManager)

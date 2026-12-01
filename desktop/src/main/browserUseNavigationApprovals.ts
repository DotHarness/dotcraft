import type { BrowserWindow } from 'electron'
import type { AppSettings } from './settings'
import { normalizeBrowserUseDomainList, resolveBrowserUseNavigationDecision } from './browserUsePolicy'
import type {
  BrowserUseApprovalRequestPayload,
  BrowserUseApprovalResponseAction,
  BrowserUseApprovalResponsePayload
} from '../shared/viewer/types'

const BROWSER_USE_APPROVAL_REQUEST_CHANNEL = 'viewer:browser:approval-request'
const BROWSER_USE_APPROVAL_TIMEOUT_MS = 120_000

export interface BrowserUsePolicyHost {
  getSettings(): AppSettings
  updateSettings(partial: Partial<AppSettings>): Promise<void>
}

interface PendingApproval {
  resolve: (action: BrowserUseApprovalResponseAction) => void
  timer: ReturnType<typeof setTimeout>
  onClosed: () => void
  owner: BrowserWindow
}

export class BrowserUseNavigationApprovals {
  private readonly pending = new Map<string, PendingApproval>()
  private nextApprovalId = 1
  private policyHost: BrowserUsePolicyHost | null = null

  setPolicyHost(host: BrowserUsePolicyHost): void {
    this.policyHost = host
  }

  handleResponse(payload: BrowserUseApprovalResponsePayload, ownerId: number): boolean {
    const pending = this.pending.get(payload.requestId)
    if (!pending || pending.owner.webContents.id !== ownerId) return false
    this.pending.delete(payload.requestId)
    clearTimeout(pending.timer)
    pending.owner.off('closed', pending.onClosed)
    pending.resolve(payload.action)
    return true
  }

  async ensureAllowed(owner: BrowserWindow, request: { threadId: string; tabId: string; url: string; sessionName?: string }): Promise<void> {
    const settings = this.policyHost?.getSettings().browserUse
    const decision = resolveBrowserUseNavigationDecision(request.url, settings)
    if (decision.kind === 'allow') return
    if (decision.kind === 'block') throw new Error(decision.reason)

    const action = await this.requestApproval(owner, {
      requestId: `browser-approval-${this.nextApprovalId++}`,
      threadId: request.threadId,
      tabId: request.tabId,
      url: request.url,
      domain: decision.domain,
      sessionName: request.sessionName
    })

    if (action === 'allowOnce') return
    if (action === 'allowDomain') {
      await this.addDomain(decision.domain, 'allowedDomains')
      return
    }
    if (action === 'blockDomain') {
      await this.addDomain(decision.domain, 'blockedDomains')
      throw new Error(`Blocked browser domain: ${decision.domain}`)
    }
    throw new Error(`Browser navigation denied for domain: ${decision.domain}`)
  }

  private requestApproval(owner: BrowserWindow, payload: BrowserUseApprovalRequestPayload): Promise<BrowserUseApprovalResponseAction> {
    if (owner.isDestroyed() || owner.webContents.isDestroyed()) {
      return Promise.resolve('deny')
    }
    return new Promise((resolve) => {
      const onClosed = () => {
        this.pending.delete(payload.requestId)
        clearTimeout(timer)
        resolve('deny')
      }
      const timer = setTimeout(() => {
        owner.off('closed', onClosed)
        this.pending.delete(payload.requestId)
        resolve('deny')
      }, BROWSER_USE_APPROVAL_TIMEOUT_MS)
      this.pending.set(payload.requestId, { resolve, timer, onClosed, owner })
      owner.once('closed', onClosed)
      owner.webContents.send(BROWSER_USE_APPROVAL_REQUEST_CHANNEL, payload)
    })
  }

  private async addDomain(domain: string, listName: 'allowedDomains' | 'blockedDomains'): Promise<void> {
    if (!this.policyHost) return
    const current = this.policyHost.getSettings().browserUse ?? {}
    const allowedDomains = normalizeBrowserUseDomainList(current.allowedDomains)
    const blockedDomains = normalizeBrowserUseDomainList(current.blockedDomains)
    if (listName === 'allowedDomains') {
      await this.policyHost.updateSettings({
        browserUse: {
          ...current,
          allowedDomains: Array.from(new Set([...allowedDomains, domain])),
          blockedDomains: blockedDomains.filter((item) => item !== domain)
        }
      })
      return
    }
    await this.policyHost.updateSettings({
      browserUse: {
        ...current,
        blockedDomains: Array.from(new Set([...blockedDomains, domain])),
        allowedDomains: allowedDomains.filter((item) => item !== domain)
      }
    })
  }
}

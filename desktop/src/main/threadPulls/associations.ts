import { isAbsolute, resolve } from 'node:path'
import { forgePullKey, parseForgeRefUrl, type ForgeRefTarget } from '../../shared/forgeReferences'
import { containsPath, type PullRepository } from './repositories'

interface HistoryItem {
  type: string
  createdAt?: string
  payload?: {
    text?: string
    phase?: string
    triggerKind?: string
    callId?: string
    toolName?: string
    arguments?: { command?: unknown; workingDir?: unknown }
    success?: boolean
    result?: string
    structuredContent?: {
      kind?: string
      changes?: { path?: unknown }[]
      output?: unknown
      exitCode?: number
    }
  }
}

export interface PullTurn {
  id: string
  status: string
  items?: HistoryItem[]
}

export interface PullEvidence {
  targets: ForgeRefTarget[]
  paths: string[]
  linkedAt: Map<string, string>
}

const CREATE = /\b(?:gh['",\s]+pr|glab['",\s]+mr)['",\s]+create\b/i

export function collectPullEvidence(turns: readonly PullTurn[]): PullEvidence {
  const targets = new Map<string, ForgeRefTarget>()
  const paths = new Set<string>()
  const linkedAt = new Map<string, string>()
  const collect = (text: string, personAt?: string): void => {
    for (const match of text.matchAll(/https:\/\/[\w.-]+\/[\w.\/-]+\/(?:pull|merge_requests)\/\d+\b/gi)) {
      const target = parseForgeRefUrl(match[0])
      if (target?.kind !== 'pull') continue
      const key = forgePullKey(target)
      targets.set(key, target)
      if (personAt && personAt > (linkedAt.get(key) ?? '')) linkedAt.set(key, personAt)
    }
  }
  for (const turn of turns) {
    const creates = new Set<string>()
    for (const { type, createdAt, payload } of turn.items ?? []) {
      if (!payload) continue
      if ((type === 'userMessage' && !payload.triggerKind) || (type === 'agentMessage' && payload.phase === 'final_answer')) {
        if (typeof payload.text === 'string') collect(payload.text, type === 'userMessage' ? createdAt : undefined)
      } else if (type === 'toolCall' && payload.toolName === 'Exec') {
        const { command, workingDir } = payload.arguments ?? {}
        if (typeof workingDir === 'string' && workingDir) paths.add(workingDir)
        if (payload.callId && typeof command === 'string' && CREATE.test(command)) creates.add(payload.callId)
      } else if (type === 'toolResult' && payload.success !== false) {
        const data = payload.structuredContent
        if (data?.kind === 'fileChange' && Array.isArray(data.changes)) {
          for (const change of data.changes) if (typeof change.path === 'string') paths.add(change.path)
        }
        if (payload.callId && creates.has(payload.callId) && (data?.exitCode ?? 0) === 0) {
          const output = data?.output ?? payload.result
          if (typeof output === 'string') collect(output)
        }
      }
    }
  }
  return { targets: [...targets.values()], paths: [...paths], linkedAt }
}

export function associatedRepositories(repos: PullRepository[], evidence: PullEvidence, cwd: string): PullRepository[] {
  const active = new Set(repos.filter(repo => repo.primary))
  for (const path of evidence.paths) {
    const file = isAbsolute(path) ? path : resolve(cwd, path)
    const match = repos.filter(repo => containsPath(repo.checkoutPath, file))
      .sort((a, b) => b.checkoutPath.length - a.checkoutPath.length)[0]
    if (match) active.add(match)
  }
  return repos.filter(repo => active.has(repo))
}

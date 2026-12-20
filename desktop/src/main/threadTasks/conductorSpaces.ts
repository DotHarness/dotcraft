import {
  CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT,
  CONDUCTOR_SPACE_NAME_LIMIT,
  isAllProjectsConductor,
  isConductorRecord,
  spaceSharedMemory,
  UPDATE_SPACE_TOOL_NAME,
  type ConductorScope,
  type ConductorSpaceChanges,
  type OwnedThreadRecord
} from '../../shared/ownedThreads'
import type { ThreadSharedMemory } from '@dotcraft/sdk/contracts'
import type { DynamicToolCallResult } from '../desktopRuntimeThreadTools'
import type { DesktopLinkedChats, LinkedChatRef } from './linkedChats'
import type { ThreadProjectHost } from './threadProjects'

export const DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY = 'desktop.conductorSpace'

export const UPDATE_SPACE_DESCRIPTION =
  'Change the space this chat conducts. The conversation shows the person each change, so do not repeat it in your reply.'

export const UPDATE_SPACE_PROPERTIES = {
  name: { type: 'string', description: `New name, up to ${CONDUCTOR_SPACE_NAME_LIMIT} characters.` },
  instructions: {
    type: 'string',
    description: `New instructions, replacing the current ones, up to ${CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT} characters. An empty string clears them.`
  },
  addProjects: { type: 'array', items: { type: 'string' }, description: 'Project ids from ListProjects.' },
  removeProjects: { type: 'array', items: { type: 'string' } }
}

export interface ConductorSpaceSource {
  findByThreadId(threadId: string): OwnedThreadRecord | undefined
  updateScope(threadId: string, scope: ConductorScope): OwnedThreadRecord | null
}

let source: ConductorSpaceSource | null = null

export function setConductorSpaceSource(next: ConductorSpaceSource | null): void {
  source = next
}

function findEditableSpace(threadId: string | null | undefined): (OwnedThreadRecord & { scope: ConductorScope }) | null {
  const record = findConductor(threadId)
  return record?.scope && !isAllProjectsConductor(record) ? { ...record, scope: record.scope } : null
}

function findConductor(threadId: string | null | undefined): OwnedThreadRecord | undefined {
  const record = threadId ? source?.findByThreadId(threadId) : undefined
  return record && isConductorRecord(record) ? record : undefined
}

export function otherConductorFollowing(
  linkedChats: DesktopLinkedChats,
  callerId: string,
  chat: Pick<LinkedChatRef, 'threadId' | 'projectId'>
): OwnedThreadRecord | undefined {
  if (!findConductor(callerId)) return undefined
  return linkedChats.parentThreadIds(chat)
    .filter((threadId) => threadId !== callerId)
    .map(findConductor)
    .find((record) => record !== undefined)
}

export function isConductorThread(threadId: string | null | undefined): boolean {
  return findConductor(threadId) !== undefined
}

export function isConductorSpaceThread(threadId: string | null | undefined): boolean {
  return findEditableSpace(threadId) !== null
}

export function conductorWorkerModel(threadId: string | undefined): ConductorScope['workerModel'] {
  return findConductor(threadId)?.scope?.workerModel
}

export function spaceMemoryFor(threadId: string | undefined): ThreadSharedMemory | undefined {
  const record = findConductor(threadId)
  return record && spaceSharedMemory(record.key, false)
}

export function conductorSpaceContextFingerprint(threadId: string | null | undefined): string {
  const scope = findConductor(threadId)?.scope
  return scope ? JSON.stringify(scope) : ''
}

export function conductorSpaceAdditionalContext(threadId: string | null): Record<string, { kind: 'application'; value: string }> {
  const record = findConductor(threadId)
  if (!record?.scope) return {}
  const scope = record.scope
  const lines = isAllProjectsConductor(record) ? [] : [
    '# Space',
    `This chat conducts the space "${scope.name}".`,
    scope.projectIds.length > 0
      ? `Its projects, by ListProjects id: ${scope.projectIds.join(', ')}. Start, follow, and check chats there.`
      : 'It has no projects yet.',
    `When the work needs another project, add it with ${UPDATE_SPACE_TOOL_NAME}.`,
    'Every chat you start on this computer reads and writes your memory too, so a brief need not repeat what is saved there.'
  ]
  const instructions = scope.instructions?.trim()
  if (instructions) {
    if (lines.length) lines.push('')
    lines.push('## Instructions for this space', instructions)
  }
  return lines.length ? { [DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]: { kind: 'application', value: lines.join('\n') } } : {}
}

export function addProjectToSpace(threadId: string, projectId: string): void {
  const space = findEditableSpace(threadId)
  if (!space || space.scope.projectIds.includes(projectId)) return
  source?.updateScope(threadId, { ...space.scope, projectIds: [...space.scope.projectIds, projectId] })
}

export async function updateSpaceTool(
  projects: ThreadProjectHost | undefined,
  args: Record<string, unknown>,
  threadId: string | undefined
): Promise<DynamicToolCallResult> {
  const space = findEditableSpace(threadId)
  if (!space || !source) return fail('TargetUnsupported', `${UPDATE_SPACE_TOOL_NAME} works only in a space's conductor.`)

  const name = optionalText(args, 'name')
  if (!name.ok) return name.error
  const instructions = optionalText(args, 'instructions', true)
  if (!instructions.ok) return instructions.error
  const added = optionalIds(args, 'addProjects')
  if (!added.ok) return added.error
  const removed = optionalIds(args, 'removeProjects')
  if (!removed.ok) return removed.error
  if (name.value === undefined && instructions.value === undefined && added.value.length === 0 && removed.value.length === 0) {
    return fail('InvalidArguments', 'Pass at least one of name, instructions, addProjects, or removeProjects.')
  }
  if (name.value !== undefined && name.value.length > CONDUCTOR_SPACE_NAME_LIMIT) {
    return fail('InvalidArguments', `name must be at most ${CONDUCTOR_SPACE_NAME_LIMIT} characters.`)
  }
  if (instructions.value !== undefined && instructions.value.length > CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT) {
    return fail('InvalidArguments', `instructions must be at most ${CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT} characters.`)
  }

  const scope = space.scope
  const notIncluded = removed.value.filter((id) => !scope.projectIds.includes(id))
  if (notIncluded.length > 0) return fail('ProjectNotInSpace', `Not in this space: ${notIncluded.join(', ')}.`)
  const known = added.value.length > 0 || removed.value.length > 0 ? await projects?.list() ?? [] : []
  const unknown = added.value.filter((id) => !known.some((project) => project.id === id))
  if (unknown.length > 0) return fail('ProjectNotFound', `Unknown project ids: ${unknown.join(', ')}. Use ListProjects for valid ids.`)

  const joining = added.value.filter((id) => !scope.projectIds.includes(id))
  const projectIds = [...scope.projectIds.filter((id) => !removed.value.includes(id)), ...joining]
  const next: ConductorScope = { ...scope, projectIds }
  if (name.value !== undefined) next.name = name.value
  if (instructions.value !== undefined) {
    if (instructions.value) next.instructions = instructions.value
    else delete next.instructions
  }
  if (!source.updateScope(space.threadId, next)) return fail('TargetUnsupported', 'The space no longer exists.')
  const named = (ids: string[]) => ids.map((id) => ({ id, name: known.find((project) => project.id === id)?.name ?? id }))
  const changes: ConductorSpaceChanges = {
    ...(next.name !== scope.name && { name: next.name }),
    ...((next.instructions ?? '') !== (scope.instructions ?? '') && { instructions: true as const }),
    ...(joining.length > 0 && { addedProjects: named(joining) }),
    ...(removed.value.length > 0 && { removedProjects: named(removed.value) })
  }
  return {
    success: true,
    contentItems: [{ type: 'text', text: `Updated the space "${next.name}". Projects: ${projectIds.length > 0 ? projectIds.join(', ') : 'none'}.` }],
    structuredContent: { changes }
  }
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: DynamicToolCallResult }

function optionalText(args: Record<string, unknown>, key: string, allowEmpty = false): Parsed<string | undefined> {
  const value = args[key]
  if (value == null) return { ok: true, value: undefined }
  if (typeof value !== 'string' || (!allowEmpty && value.trim() === '')) {
    return { ok: false, error: fail('InvalidArguments', `${key} must be a ${allowEmpty ? '' : 'non-empty '}string.`) }
  }
  return { ok: true, value: value.trim() }
}

function optionalIds(args: Record<string, unknown>, key: string): Parsed<string[]> {
  const value = args[key]
  if (value == null) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || id.trim() === '')) {
    return { ok: false, error: fail('InvalidArguments', `${key} must be a list of project ids.`) }
  }
  return { ok: true, value: [...new Set(value.map((id: string) => id.trim()))] }
}

function fail(errorCode: string, errorMessage: string): DynamicToolCallResult {
  return { success: false, errorCode, errorMessage }
}

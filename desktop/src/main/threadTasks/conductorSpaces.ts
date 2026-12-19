import {
  CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT,
  CONDUCTOR_SPACE_NAME_LIMIT,
  UPDATE_SPACE_TOOL_NAME,
  type ConductorScope,
  type ConductorSpaceChanges,
  type OwnedThreadRecord
} from '../../shared/ownedThreads'
import type { DynamicToolCallResult } from '../desktopRuntimeThreadTools'
import type { ThreadProjectHost } from './threadProjects'

export const DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY = 'desktop.conductorSpace'

export const UPDATE_SPACE_DESCRIPTION =
  'Change the space this chat conducts: rename it, replace its instructions, or add and remove projects by the ids ListProjects returns. Changes apply at once, and the conversation shows the person a notice of each one, so do not list them again in your reply.'

export const UPDATE_SPACE_PROPERTIES = {
  name: { type: 'string', description: 'New name for the space.' },
  instructions: {
    type: 'string',
    description: `Replaces the space's instructions, which every chat the space starts follows. Pass an empty string to clear them. At most ${CONDUCTOR_SPACE_INSTRUCTIONS_LIMIT} characters.`
  },
  addProjects: { type: 'array', items: { type: 'string' }, description: 'Project ids to add.' },
  removeProjects: { type: 'array', items: { type: 'string' }, description: 'Project ids to remove.' }
}

export interface ConductorSpaceSource {
  findByThreadId(threadId: string): OwnedThreadRecord | undefined
  updateScope(threadId: string, scope: ConductorScope): OwnedThreadRecord | null
}

let source: ConductorSpaceSource | null = null

export function setConductorSpaceSource(next: ConductorSpaceSource | null): void {
  source = next
}

function findSpace(threadId: string | null | undefined): (OwnedThreadRecord & { scope: ConductorScope }) | null {
  if (!threadId || !source) return null
  const record = source.findByThreadId(threadId)
  return record?.scope ? { ...record, scope: record.scope } : null
}

export function isConductorSpaceThread(threadId: string | null | undefined): boolean {
  return findSpace(threadId) !== null
}

export function conductorSpaceContextFingerprint(threadId: string | null | undefined): string {
  const space = findSpace(threadId)
  return space ? JSON.stringify(space.scope) : ''
}

export function conductorSpaceAdditionalContext(threadId: string | null): Record<string, { kind: 'application'; value: string }> {
  const space = findSpace(threadId)
  return space ? { [DESKTOP_CONDUCTOR_SPACE_CONTEXT_KEY]: { kind: 'application', value: formatSpace(space.scope) } } : {}
}

function formatSpace(scope: ConductorScope): string {
  const lines = [
    '# Space',
    `This chat conducts the space "${scope.name}", one piece of the person's work.`,
    scope.projectIds.length > 0
      ? `Its projects, by ListProjects id: ${scope.projectIds.join(', ')}.`
      : 'It has no projects yet.',
    `Start chats only in its projects. When the work belongs in another project, add it with ${UPDATE_SPACE_TOOL_NAME} first.`
  ]
  const instructions = scope.instructions?.trim()
  if (instructions) lines.push('', '## Instructions for this space', instructions)
  return lines.join('\n')
}

export async function updateSpaceTool(
  projects: ThreadProjectHost | undefined,
  args: Record<string, unknown>,
  threadId: string | undefined
): Promise<DynamicToolCallResult> {
  const space = findSpace(threadId)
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

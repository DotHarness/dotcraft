export type VisibleReasoningEffort = 'low' | 'medium' | 'high' | 'extraHigh' | 'max' | 'ultra' | 'persistent'

export const SELECTABLE_REASONING_LEVELS = ['low', 'medium', 'high', 'extraHigh', 'max', 'ultra'] as const

export const DEFAULT_VISIBLE_REASONING_EFFORTS: readonly VisibleReasoningEffort[] = ['low', 'medium', 'high', 'extraHigh']

const KNOWN_EFFORTS = new Set<string>([...SELECTABLE_REASONING_LEVELS, 'persistent'])

export function normalizeVisibleReasoningEfforts(value: unknown): VisibleReasoningEffort[] | undefined {
  if (!Array.isArray(value)) return undefined
  return [...new Set(value.filter((item): item is VisibleReasoningEffort =>
    typeof item === 'string' && KNOWN_EFFORTS.has(item)))]
}

export function isReasoningEffortVisible(
  effort: string,
  visible: readonly VisibleReasoningEffort[],
  current?: string | null
): boolean {
  return effort === current || !KNOWN_EFFORTS.has(effort) || visible.includes(effort as VisibleReasoningEffort)
}

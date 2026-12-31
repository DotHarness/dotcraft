import type { ThreadMode } from '../types/conversation'
import type { ThreadConfiguration } from '@dotcraft/sdk/contracts'
import { TASK_LIST_INSTRUCTIONS } from '../../shared/taskListInstructions'
import type {
  ApprovalPolicyWire,
  InferenceSpeedWire,
  ReasoningConfigurationWire
} from '../types/thread'

export interface WelcomeThreadConfigurationInput {
  mode: ThreadMode
  providerId?: string
  model?: string
  reasoning: ReasoningConfigurationWire
  speed?: InferenceSpeedWire
  approvalPolicy?: Extract<ApprovalPolicyWire, 'prompt' | 'autoApprove'>
  approvalPolicyExplicit: boolean
  agentProfileId?: string | null
  goalsReplaced?: boolean
}

export function buildWelcomeThreadConfiguration(
  input: WelcomeThreadConfigurationInput
): ThreadConfiguration {
  const config: ThreadConfiguration = { developerInstructions: TASK_LIST_INSTRUCTIONS }
  const profileId = input.agentProfileId?.trim()
  const providerId = input.providerId?.trim()
  const model = input.model?.trim()

  if (profileId) {
    config.agentProfileId = profileId
  } else {
    config.mode = input.mode
    if (input.approvalPolicyExplicit && input.approvalPolicy) {
      config.approvalPolicy = input.approvalPolicy
    }
  }

  if (providerId && model && model !== 'Default') {
    config.providerId = providerId
    config.model = model
  }
  config.reasoning = { ...input.reasoning }
  if (input.speed) config.speed = input.speed
  if (input.goalsReplaced) config.goals = false

  return config
}

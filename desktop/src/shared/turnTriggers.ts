/** Turn triggers Desktop sends to name actions the server cannot tell apart. */
export const DESKTOP_TURN_TRIGGERS = {
  agentCreateThread: 'agentCreateThread',
  agentSendMessage: 'agentSendMessage',
  conductorCheckIn: 'conductorCheckIn',
  nextStep: 'nextStep',
  pullRequestAutoFix: 'pullRequestAutoFix'
} as const

export type DesktopTurnTrigger = typeof DESKTOP_TURN_TRIGGERS[keyof typeof DESKTOP_TURN_TRIGGERS]

export interface TurnOriginParams {
  turnTrigger: DesktopTurnTrigger
  parentThreadId?: string
  parentTurnId?: string
  rootThreadId?: string
  rootTurnId?: string
}

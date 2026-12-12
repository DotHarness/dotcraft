export const OPENAI_RESPONSES_PROTOCOL = 'openai-responses'
export const OPENAI_CHAT_COMPLETIONS_PROTOCOL = 'openai-chat-completions'
export const ANTHROPIC_MESSAGES_PROTOCOL = 'anthropic-messages'
export const GOOGLE_INTERACTIONS_PROTOCOL = 'google-interactions'

export type DesktopProviderProtocol =
  | typeof OPENAI_RESPONSES_PROTOCOL
  | typeof OPENAI_CHAT_COMPLETIONS_PROTOCOL
  | typeof ANTHROPIC_MESSAGES_PROTOCOL
  | typeof GOOGLE_INTERACTIONS_PROTOCOL

export const DESKTOP_PROVIDER_PROTOCOLS: DesktopProviderProtocol[] = [
  OPENAI_RESPONSES_PROTOCOL,
  OPENAI_CHAT_COMPLETIONS_PROTOCOL,
  ANTHROPIC_MESSAGES_PROTOCOL,
  GOOGLE_INTERACTIONS_PROTOCOL
]

export const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1'
export const DEFAULT_ANTHROPIC_ENDPOINT = 'https://api.anthropic.com'
export const DEFAULT_GOOGLE_ENDPOINT = 'https://generativelanguage.googleapis.com/v1'

export function tryNormalizeProviderProtocol(value: unknown): DesktopProviderProtocol | null {
  if (typeof value !== 'string') {
    return null
  }

  switch (value.trim().toLowerCase()) {
    case OPENAI_RESPONSES_PROTOCOL:
      return OPENAI_RESPONSES_PROTOCOL
    case OPENAI_CHAT_COMPLETIONS_PROTOCOL:
      return OPENAI_CHAT_COMPLETIONS_PROTOCOL
    case ANTHROPIC_MESSAGES_PROTOCOL:
      return ANTHROPIC_MESSAGES_PROTOCOL
    case GOOGLE_INTERACTIONS_PROTOCOL:
      return GOOGLE_INTERACTIONS_PROTOCOL
    default:
      return null
  }
}

export function normalizeProviderProtocol(value: unknown): DesktopProviderProtocol {
  return tryNormalizeProviderProtocol(value) ?? OPENAI_CHAT_COMPLETIONS_PROTOCOL
}

export function defaultProviderEndpoint(protocol: DesktopProviderProtocol): string {
  if (protocol === ANTHROPIC_MESSAGES_PROTOCOL) return DEFAULT_ANTHROPIC_ENDPOINT
  if (protocol === GOOGLE_INTERACTIONS_PROTOCOL) return DEFAULT_GOOGLE_ENDPOINT
  return DEFAULT_OPENAI_ENDPOINT
}

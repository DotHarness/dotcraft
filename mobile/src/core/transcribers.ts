import type { ProviderListResult } from '@dotcraft/sdk/contracts'

export interface Transcriber {
  id: string
  name: string
  chatGpt: boolean
}

export function readyTranscribers({ providers }: ProviderListResult): Transcriber[] {
  return (providers ?? []).flatMap((provider): Transcriber[] => {
    const chatGpt = provider.authMethod === 'chatgptOAuth'
    const ready = chatGpt ? provider.isAuthenticated : provider.hasApiKey
    if (!provider.id || !provider.supportsTranscription || !ready) return []
    return [{ id: provider.id, name: chatGpt ? 'ChatGPT' : provider.displayName || provider.id, chatGpt }]
  })
}

export function computerTranscribers(models: Record<string, { transcribers: Transcriber[] }>): Transcriber[] {
  const all = Object.values(models).flatMap(({ transcribers }) => transcribers)
  return [...new Map(all.map((transcriber) => [transcriber.id, transcriber])).values()]
}

/** A provider with an API key bills its use, so it only counts once the user has chosen it. */
export function chosenTranscriber(ready: Transcriber[], choice: string | undefined): Transcriber | null {
  return ready.find((transcriber) => (choice ? transcriber.id === choice : transcriber.chatGpt)) ?? null
}

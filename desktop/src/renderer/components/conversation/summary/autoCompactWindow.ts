export const AUTO_COMPACT_WINDOWS = [1_000_000, 500_000, 400_000, 300_000] as const

const FIT_MARGIN_TOKENS = 50_000
export const RECOMMENDED_WINDOW_TOKENS = 400_000

export interface AutoCompactWindowChoice {
  readonly tokens: number | null
  readonly autoTokens: number
}

export interface AutoCompactWindowOption {
  readonly tokens: number
  readonly tooSmall: boolean
  readonly recommended: boolean
}

export interface AutoCompactWindowMenu {
  readonly autoTooSmall: boolean
  readonly sizes: readonly AutoCompactWindowOption[]
}

function tooSmall(tokens: number, usedTokens: number): boolean {
  return tokens - FIT_MARGIN_TOKENS <= usedTokens
}

export function autoCompactWindowMenu(choice: AutoCompactWindowChoice, usedTokens: number): AutoCompactWindowMenu {
  const sizes = new Set<number>(AUTO_COMPACT_WINDOWS)
  if (choice.tokens !== null) sizes.add(choice.tokens)
  return {
    autoTooSmall: choice.tokens !== null && tooSmall(choice.autoTokens, usedTokens),
    sizes: [...sizes]
      .sort((a, b) => b - a)
      .map((tokens) => {
        const small = tokens !== choice.tokens && tooSmall(tokens, usedTokens)
        return { tokens, tooSmall: small, recommended: tokens === RECOMMENDED_WINDOW_TOKENS && choice.autoTokens > tokens && choice.autoTokens <= 1_000_000 && !small }
      })
  }
}

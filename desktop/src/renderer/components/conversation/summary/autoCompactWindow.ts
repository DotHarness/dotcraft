export const AUTO_COMPACT_WINDOWS = [1_000_000, 500_000, 400_000, 300_000] as const

const FIT_MARGIN_TOKENS = 50_000
const RECOMMEND_ABOVE_TOKENS = 200_000

export interface AutoCompactWindowChoice {
  readonly tokens: number | null
  readonly autoTokens: number
}

export interface AutoCompactWindowOption {
  readonly tokens: number
  readonly tooSmall: boolean
}

export interface AutoCompactWindowMenu {
  readonly autoRecommended: boolean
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
    autoRecommended: (choice.tokens ?? choice.autoTokens) > RECOMMEND_ABOVE_TOKENS,
    autoTooSmall: choice.tokens !== null && tooSmall(choice.autoTokens, usedTokens),
    sizes: [...sizes]
      .sort((a, b) => b - a)
      .map((tokens) => ({ tokens, tooSmall: tokens !== choice.tokens && tooSmall(tokens, usedTokens) }))
  }
}

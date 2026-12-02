import { describe, expect, it } from 'vitest'
import { searchProjectEmojis, type ProjectEmoji } from '../components/projects/projectEmojiData'

const emoji = (value: string, label: string, order: number, tags: string[] = []): ProjectEmoji =>
  ({ emoji: value, label, tags, group: 0, order })

describe('searchProjectEmojis', () => {
  it('puts the exact name first, then name prefixes, names, and tag-only matches', () => {
    const emojis = [
      emoji('🧑‍🚀', 'astronaut', 1, ['rocket', 'space']),
      emoji('🎉', 'party popper', 2, ['celebration']),
      emoji('🚀', 'rocket', 3, ['space']),
      emoji('🛰️', 'rocket launch pad', 4),
      emoji('🎆', 'fireworks rocket', 5)
    ]

    expect(searchProjectEmojis(emojis, ' Rocket ', 'en').map((entry) => entry.emoji))
      .toEqual(['🚀', '🛰️', '🎆', '🧑‍🚀'])
    expect(searchProjectEmojis(emojis, '', 'en')).toEqual([])
  })
})

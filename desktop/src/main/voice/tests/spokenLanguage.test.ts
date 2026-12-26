import { expect, it } from 'vitest'

import { spokenLanguage } from '../spokenLanguage'

it.each([
  ['zh-Hans', ['en-US', 'fr-FR'], 'zh-Hans'],
  ['en', ['en-US', 'zh-CN', 'ja-JP'], 'zh-CN'],
  ['en', ['en-GB'], 'en'],
])('hints %s with system languages %j as %s', (display, system, expected) => {
  expect(spokenLanguage(display, system)).toBe(expected)
})

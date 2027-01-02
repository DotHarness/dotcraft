import { expect, it } from 'vitest'
import { notificationPreview } from '../notificationPreview'

it('reduces a Markdown reply to one short plain line without harming code names', () => {
  expect(notificationPreview('## Done\n\n- **Fixed** `user_id` in [login](src/login.ts)\n\n```ts\nok\n```\nSee #12'))
    .toBe('Done Fixed user_id in login See #12')
  expect(notificationPreview('```ts\nconst ok = true\n```')).toBe('const ok = true')
  expect([...notificationPreview('😀'.repeat(300))]).toHaveLength(200)
  expect(notificationPreview(null)).toBe('')
})

import { describe, expect, it } from 'vitest'
import { formatOwnedNotificationPreview } from '../threadTasks/ownedThreadCheckIn'

describe('ownedThreadCheckIn', () => {
  it('strips markdown formatting and truncates notification previews', () => {
    expect(formatOwnedNotificationPreview('**Build** passed ```ts\nok\n```')).toBe('Build passed')
    expect(formatOwnedNotificationPreview('a'.repeat(200)).length).toBe(160)
  })
})

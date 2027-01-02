import { describe, expect, it } from 'vitest'
import { forgetImages, imageKey, imageScope, rememberedImage, rememberImage, threadImageKey } from './imageCache'

describe('imageCache', () => {
  it('scopes thread image references by thread id while keeping filesystem keys project-scoped', () => {
    const scope = imageScope('comp-1', 'proj-1')
    const ref = { turnId: 'turn_001', itemId: 'item_001', index: 1 }
    const keyA = threadImageKey(scope, 'thread-a', ref)
    const keyB = threadImageKey(scope, 'thread-b', ref)
    const fileKey = imageKey(scope, '/ws/photo.png')

    expect(keyA).not.toBe(keyB)
    rememberImage(keyA, 'data:image/png;base64,AAA')
    rememberImage(keyB, 'data:image/png;base64,BBB')
    rememberImage(fileKey, 'data:image/png;base64,FILE')

    expect(rememberedImage(keyA)).toBe('data:image/png;base64,AAA')
    expect(rememberedImage(keyB)).toBe('data:image/png;base64,BBB')
    expect(rememberedImage(fileKey)).toBe('data:image/png;base64,FILE')

    forgetImages('comp-1')
    expect(rememberedImage(keyA)).toBeUndefined()
    expect(rememberedImage(keyB)).toBeUndefined()
    expect(rememberedImage(fileKey)).toBeUndefined()
  })
})

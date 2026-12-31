import { beforeAll, describe, expect, it } from 'vitest'
import { ensureLocaleLoaded, translate, type AppLocale, type MessageKey } from '../../shared/locales'

beforeAll(() => ensureLocaleLoaded('zh-Hans'))
import { getChannelVisualMeta } from '../components/ui/channelMeta'
import { surfaceLabel, usageKeyLabel, type TFn } from '../components/settings/usage/usageLabels'

function makeT(locale: AppLocale): TFn {
  return (key, vars) => translate(locale, key as MessageKey, vars)
}

describe('usageLabels', () => {
  it('maps dreams surface to the localized Dreams label', () => {
    const tEn = makeT('en')
    const tZh = makeT('zh-Hans')

    expect(surfaceLabel(tEn, 'dreams')).toBe('Dreams')
    expect(usageKeyLabel(tEn, 'surface', 'dreams')).toBe('Dreams')
    expect(usageKeyLabel(tZh, 'surface', 'dreams')).toBe('梦境')
  })

  it('provides fallback channel visual metadata for dreams', () => {
    const meta = getChannelVisualMeta('dreams')
    expect(meta.id).toBe('dreams')
    expect(meta.label).toBe('Dreams')
    expect(meta.kind).toBe('system')
  })
})

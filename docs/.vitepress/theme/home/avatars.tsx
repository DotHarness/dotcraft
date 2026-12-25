import { renderToStaticMarkup } from 'react-dom/server'
import { CONDUCTOR_OUTFIT } from '../../../../desktop/src/renderer/components/conductor/conductorOutfit'
import { AppearanceAvatar } from '../../../../sdk/typescript/packages/avatar/src/Avatar'
import { originalAppearance, type Appearance } from '../../../../sdk/typescript/packages/avatar/src/appearanceModel'
import { AvatarOutfitProvider } from '../../../../sdk/typescript/packages/avatar/src/pack'

let serial = 0

function unique(markup: string): string {
  serial++
  const prefix = `dch${serial}-`
  const ids = new Set([...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]))
  let out = markup
  for (const id of ids) {
    out = out
      .replaceAll(`"${id}"`, `"${prefix}${id}"`)
      .replaceAll(`#${id})`, `#${prefix}${id})`)
      .replaceAll(`#${id}"`, `#${prefix}${id}"`)
  }
  return out
}

export function renderMascot(size: number, items: Partial<Appearance> = {}): string {
  return unique(renderToStaticMarkup(<AppearanceAvatar appearance={{ ...originalAppearance, ...items }} state="idle" size={size} motion="system" />))
}

export function renderConductor(size: number): string {
  return unique(renderToStaticMarkup(
    <AvatarOutfitProvider {...CONDUCTOR_OUTFIT}>
      <AppearanceAvatar appearance={originalAppearance} state="working" expression="operator" size={size} motion="system" />
    </AvatarOutfitProvider>
  ))
}

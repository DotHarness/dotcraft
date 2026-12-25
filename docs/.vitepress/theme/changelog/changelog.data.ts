import { defineLoader } from 'vitepress'
import { avatarSources, loadAvatars } from '../home/avatarMarkup'

export interface ChangelogData {
  mascot: string
  pets: string[]
}

declare const data: ChangelogData
export { data }

export default defineLoader({
  watch: avatarSources.map((source) => source.replace(/^\.\//, '../home/')),
  async load(): Promise<ChangelogData> {
    const { renderMascot } = await loadAvatars()
    return {
      mascot: renderMascot(96, { hand: 'runebound-tome' }),
      pets: [
        renderMascot(96, { hand: 'pet-dragon' }),
        renderMascot(96, { back: 'cloud-dragon' }),
        renderMascot(96, { head: 'maneki-neko' }),
        renderMascot(96, { skin: 'pixel' }),
        renderMascot(96, { back: 'dragon-wings' }),
        renderMascot(96, { head: 'ringed-planet' })
      ]
    }
  }
})

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMarkdownRenderer, defineLoader, type SiteConfig } from 'vitepress'
import { lucideParts, simpleIconParts, type IconParts } from '../icons'
import { avatarSources, loadAvatars } from './avatarMarkup'

export interface HomeData {
  mascots: Record<'hero' | 'close' | 'conducting' | 'repair', string>
  team: string[]
  icons: Record<string, IconParts>
  program: string
}

declare const data: HomeData
export { data }

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../../..')
const docs = resolve(repo, 'docs')
const harnessPage = resolve(docs, 'extend/harness/index.md')

const lucide = [
  'arrow-right', 'check', 'chevron-down', 'chevron-right', 'copy', 'cpu', 'download', 'external-link',
  'file-code', 'layers', 'mouse-pointer-2'
]
const simple = ['android', 'apple', 'dotnet', 'github', 'linux', 'npm', 'nuget', 'windows']

async function highlightProgram(): Promise<string> {
  const source = readFileSync(harnessPage, 'utf8').replace(/\r\n/g, '\n')
  const fence = /```csharp\n([\s\S]*?)```/.exec(source)
  if (!fence) throw new Error('The Harness overview has no C# sample')
  const code = fence[1]
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()
  const config = (globalThis as { VITEPRESS_CONFIG?: SiteConfig }).VITEPRESS_CONFIG
  const md = await createMarkdownRenderer(config?.srcDir ?? docs, config?.markdown, config?.site.base, config?.logger)
  const pre = /<pre[\s\S]*<\/pre>/.exec(md.render(`\`\`\`csharp\n${code}\n\`\`\`\n`))
  if (!pre) throw new Error('The C# sample did not highlight')
  return pre[0].replace(' v-pre=""', '')
}

export default defineLoader({
  watch: [...avatarSources, '../../../extend/harness/index.md'],
  async load(): Promise<HomeData> {
    const { renderConductor, renderMascot } = await loadAvatars()
    return {
      mascots: {
        hero: renderMascot(84),
        close: renderMascot(72),
        conducting: renderConductor(96),
        repair: renderMascot(96, { hand: 'wrench', head: 'hard-hat' })
      },
      team: [
        renderMascot(96, { skin: 'ghost' }),
        renderMascot(96, { skin: 'afterglow' }),
        renderMascot(96, { skin: 'lava', back: 'dragon-wings', face: 'dragon-visor' }),
        renderMascot(96, { skin: 'pixel' }),
        renderMascot(96, { back: 'great-wave', face: 'porthole-helmet' }),
        renderMascot(96, { skin: 'laser-sticker' })
      ],
      icons: Object.fromEntries([
        ...lucide.map((name) => [name, lucideParts(name)]),
        ...simple.map((name) => [name, simpleIconParts(name)])
      ]),
      program: await highlightProgram()
    }
  }
})

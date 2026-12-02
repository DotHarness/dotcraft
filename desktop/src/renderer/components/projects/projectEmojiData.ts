import type { AppLocale } from '../../../shared/locales'

export interface ProjectEmoji {
  emoji: string
  label: string
  tags: readonly string[]
  group: number
  order: number
}

export const PROJECT_EMOJI_GROUPS = [
  { group: 0, id: 'smileys' },
  { group: 1, id: 'people' },
  { group: 3, id: 'nature' },
  { group: 4, id: 'food' },
  { group: 5, id: 'travel' },
  { group: 6, id: 'activities' },
  { group: 7, id: 'objects' },
  { group: 8, id: 'symbols' },
  { group: 9, id: 'flags' }
] as const
export type ProjectEmojiGroupId = typeof PROJECT_EMOJI_GROUPS[number]['id']

export const SUGGESTED_PROJECT_EMOJIS = ['🚀', '✨', '🔥', '💡', '🧪', '📦', '🎨', '🐛'] as const

const MAX_EMOJI_VERSION = 15
const RECENT_STORAGE_KEY = 'dotcraft.projectAppearance.recentEmojis'
const MAX_RECENT_EMOJIS = 16

interface CompactEmojiRecord {
  hexcode: string
  label: string
  unicode: string
  group?: number
  order?: number
  tags?: string[]
}

type JsonModule = Promise<{ default: unknown }>

const LOADERS: Record<AppLocale, () => JsonModule> = {
  en: () => import('emojibase-data/en/compact.json'),
  'zh-Hans': () => import('emojibase-data/zh/compact.json'),
  ja: () => import('emojibase-data/ja/compact.json'),
  ko: () => import('emojibase-data/ko/compact.json'),
  es: () => import('emojibase-data/es/compact.json'),
  fr: () => import('emojibase-data/fr/compact.json'),
  de: () => import('emojibase-data/de/compact.json')
}

const loaded = new Map<AppLocale, Promise<ProjectEmoji[]>>()

async function newerHexcodes(): Promise<Set<string>> {
  const versions = (await import('emojibase-data/versions/emoji.json')).default as Record<string, string[]>
  return new Set(Object.entries(versions)
    .filter(([version]) => Number.parseFloat(version) > MAX_EMOJI_VERSION)
    .flatMap(([, hexcodes]) => hexcodes))
}

export function loadProjectEmojis(locale: AppLocale): Promise<ProjectEmoji[]> {
  const existing = loaded.get(locale)
  if (existing) return existing
  const pending = Promise.all([LOADERS[locale](), newerHexcodes()]).then(([module, newer]) =>
    (module.default as CompactEmojiRecord[])
      .filter((record) =>
        record.group != null && record.group !== 2 && record.order != null && !newer.has(record.hexcode))
      .map((record) => ({
        emoji: record.unicode,
        label: record.label,
        tags: record.tags ?? [],
        group: record.group as number,
        order: record.order as number
      }))
      .sort((a, b) => a.order - b.order))
  pending.catch(() => loaded.delete(locale))
  loaded.set(locale, pending)
  return pending
}

export function emojiKey(emoji: string): string {
  return emoji.replaceAll('️', '')
}

export function searchProjectEmojis(emojis: readonly ProjectEmoji[], query: string, locale: string): ProjectEmoji[] {
  const terms = query.trim().toLocaleLowerCase(locale).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const phrase = terms.join(' ')
  const ranked: { entry: ProjectEmoji; rank: number }[] = []
  for (const entry of emojis) {
    const label = entry.label.toLocaleLowerCase(locale)
    if (!terms.every((term) => label.includes(term) || entry.tags.some((tag) => tag.includes(term)))) continue
    const rank = label === phrase ? 0 : label.startsWith(phrase) ? 1 : terms.every((term) => label.includes(term)) ? 2 : 3
    ranked.push({ entry, rank })
  }
  return ranked.sort((a, b) => a.rank - b.rank || a.entry.order - b.entry.order).map(({ entry }) => entry)
}

export function readRecentProjectEmojis(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
  } catch {
    return []
  }
}

export function rememberRecentProjectEmoji(emoji: string): void {
  const recent = [emoji, ...readRecentProjectEmojis().filter((value) => value !== emoji)].slice(0, MAX_RECENT_EMOJIS)
  localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(recent))
}

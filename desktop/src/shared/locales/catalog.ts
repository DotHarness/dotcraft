import type { AppLocale } from './types'
import { DEFAULT_LOCALE } from './types'
import { MESSAGES_EN, type MessageId } from './messages/en'

type MessageTable = Record<string, string>

const LOADED_CATALOGS: Partial<Record<AppLocale, MessageTable>> = {
  en: MESSAGES_EN as unknown as MessageTable
}

const LOCALE_LOADERS: Record<Exclude<AppLocale, 'en'>, () => Promise<MessageTable>> = {
  'zh-Hans': () => import('./messages/zh-Hans').then((mod) => mod.MESSAGES_ZH_HANS as MessageTable),
  ja: () => import('./messages/ja').then((mod) => mod.MESSAGES_JA as MessageTable),
  ko: () => import('./messages/ko').then((mod) => mod.MESSAGES_KO as MessageTable),
  es: () => import('./messages/es').then((mod) => mod.MESSAGES_ES as MessageTable),
  fr: () => import('./messages/fr').then((mod) => mod.MESSAGES_FR as MessageTable),
  de: () => import('./messages/de').then((mod) => mod.MESSAGES_DE as MessageTable)
}

const inflight = new Map<AppLocale, Promise<void>>()
const listeners = new Set<(locale: AppLocale) => void>()

export function isLocaleLoaded(locale: AppLocale): boolean {
  return LOADED_CATALOGS[locale] !== undefined
}

export function ensureLocaleLoaded(locale: AppLocale): Promise<void> {
  if (LOADED_CATALOGS[locale]) return Promise.resolve()
  const existing = inflight.get(locale)
  if (existing) return existing

  const loader = LOCALE_LOADERS[locale as Exclude<AppLocale, 'en'>]
  if (!loader) return Promise.resolve()

  const promise = loader()
    .then((table) => {
      LOADED_CATALOGS[locale] = table
      inflight.delete(locale)
      for (const listener of listeners) listener(locale)
    })
    .catch((error) => {
      inflight.delete(locale)
      throw error
    })
  inflight.set(locale, promise)
  return promise
}

export function subscribeLocaleLoaded(listener: (locale: AppLocale) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Flat message keys shared by main and renderer. Values may contain `{{name}}` placeholders.
 */
export function translate(
  locale: AppLocale,
  key: MessageId | string,
  vars?: Record<string, string | number>
): string {
  const fallback = LOADED_CATALOGS[DEFAULT_LOCALE]!
  const table = LOADED_CATALOGS[locale] ?? fallback
  let s = table[key] ?? fallback[key] ?? String(key)
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), () => String(v))
    }
  }
  return s
}

export type MessageKey = MessageId

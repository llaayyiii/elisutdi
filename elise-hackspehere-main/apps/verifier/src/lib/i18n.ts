// The verifier's interface language: English by default, Indonesian second. `?lang=en|id` wins, then the choice saved
// in localStorage, then English. Every word on the page comes from the two dictionaries below; the Indonesian side must
// have exactly the English keys (typecheck) and the same {placeholders} (test/i18n.test.ts). No React here, so
// node:test can load it.
import { en } from './messages/en.ts'
import { id } from './messages/id.ts'

export const LOCALES = ['en', 'id'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'en'
export const LANG_KEY = 'elise-verifier-lang'
export const isLocale = (v: unknown): v is Locale => v === 'en' || v === 'id'

export type MsgKey = keyof typeof en
export type Vars = Record<string, string | number>
export type T = (key: MsgKey, vars?: Vars) => string

export const MESSAGES: Record<Locale, Record<MsgKey, string>> = { en, id }

/** The locale for a page load: `?lang=` in `search`, then the stored choice, then English. */
export function pickLocale(search: string, stored: string | null | undefined): Locale {
  const fromUrl = new URLSearchParams(search).get('lang')
  if (isLocale(fromUrl)) return fromUrl
  if (isLocale(stored)) return stored
  return DEFAULT_LOCALE
}

const PLACEHOLDER = /\{(\w+)\}/g

/** `t('key', { name })`: numbers are formatted for the locale; a missing value leaves the placeholder visible. */
export function createT(locale: Locale): T {
  const messages = MESSAGES[locale]
  const nf = new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-US')
  return (key, vars) => {
    const text = messages[key] ?? key
    if (!vars) return text
    return text.replace(PLACEHOLDER, (whole, name: string) => {
      const v = vars[name]
      if (v === undefined) return whole
      return typeof v === 'number' ? nf.format(v) : v
    })
  }
}

export const placeholdersOf = (text: string) => [...new Set([...text.matchAll(PLACEHOLDER)].map(m => m[1]))].sort()

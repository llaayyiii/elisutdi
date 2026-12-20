// Display preferences, kept in a cookie so the server renders them on first paint (no flash). The theme is handled
// separately by next-themes.
import { cookies } from 'next/headers'
import { config } from './config.ts'
import { DEFAULT_LOCALE, LOCALES, type Locale } from './i18n/core.ts'

export type Prefs = {
  text: 'md' | 'lg' | 'xl'
  lang: Locale
  density: 'comfortable' | 'compact'
  motion: 'full' | 'reduce'
}

export const DEFAULT_PREFS: Prefs = { text: 'md', lang: DEFAULT_LOCALE, density: 'comfortable', motion: 'full' }
export const PREFS_COOKIE = 'elise_prefs'

const ALLOWED: { [K in keyof Prefs]: Prefs[K][] } = {
  text: ['md', 'lg', 'xl'],
  lang: [...LOCALES],
  density: ['comfortable', 'compact'],
  motion: ['full', 'reduce'],
}

/** Known values only; anything else falls back to the default. */
export function parsePrefs(raw: Partial<Record<keyof Prefs, unknown>> | null | undefined): Prefs {
  const out: Record<string, unknown> = { ...DEFAULT_PREFS }
  for (const k of Object.keys(ALLOWED) as (keyof Prefs)[]) {
    const v = raw?.[k]
    if ((ALLOWED[k] as unknown[]).includes(v)) out[k] = v
  }
  return out as Prefs
}

export async function readPrefs(): Promise<Prefs> {
  const raw = (await cookies()).get(PREFS_COOKIE)?.value
  try {
    return parsePrefs(raw ? JSON.parse(raw) : null)
  } catch {
    return DEFAULT_PREFS
  }
}

/** Saves the preferences for a year (httpOnly: only the server reads them, to render the first paint right). */
export async function writePrefs(prefs: Prefs) {
  ;(await cookies()).set(PREFS_COOKIE, JSON.stringify(prefs), {
    httpOnly: true,
    sameSite: 'lax',
    secure: config().cookieSecure,
    maxAge: 365 * 24 * 3600,
    path: '/',
  })
}

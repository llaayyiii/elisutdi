// Server side of the catalog: server components, server actions, route handlers. The locale comes from the
// `elise_prefs` cookie (lib/prefs.ts) and defaults to English.
import { cache } from 'react'
import { readPrefs } from '../prefs.ts'
import { createT, DEFAULT_LOCALE, type Locale } from './core.ts'
import { makeFormat } from './format.ts'
import { type Messages, messages } from './messages/index.ts'

/** This request's locale; outside a request (no cookies to read) the default. */
export const getLocale = cache(async (): Promise<Locale> => {
  try {
    return (await readPrefs()).lang
  } catch {
    return DEFAULT_LOCALE
  }
})

/** `t` for one locale, outside a request (tests, scripts, a locale picked by hand). */
export const translatorFor = (locale: Locale) => createT<Messages>(messages[locale], locale)

/** `{ t, f, locale }` for this request: `t('area.section.key', vars)` and the locale's number/date/money formatter. */
export const getI18n = cache(async () => {
  const locale = await getLocale()
  return { locale, t: translatorFor(locale), f: makeFormat(locale) }
})

export const getT = async () => (await getI18n()).t

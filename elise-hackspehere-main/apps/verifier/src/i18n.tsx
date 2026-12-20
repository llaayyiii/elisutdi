// The page's language for React: picked once from `?lang=` / localStorage / English, switched with the EN/ID toggle.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createT, LANG_KEY, type Locale, pickLocale, type T } from './lib/i18n.ts'

type Ctx = { locale: Locale; t: T; setLocale: (l: Locale) => void }
const I18nContext = createContext<Ctx | null>(null)

function storedLocale(): string | null {
  try {
    return localStorage.getItem(LANG_KEY)
  } catch {
    return null
  }
}

export function initialLocale(): Locale {
  return pickLocale(window.location.search, storedLocale())
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale)

  useEffect(() => {
    document.documentElement.lang = locale
    // a `?lang=` choice is remembered like a toggle, so the other verifier pages keep it
    try {
      localStorage.setItem(LANG_KEY, locale)
    } catch {}
  }, [locale])

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l)
    // drop `?lang=` so a reload keeps the toggled language; the fragment (the proof) stays
    const url = new URL(window.location.href)
    if (url.searchParams.has('lang')) {
      url.searchParams.delete('lang')
      history.replaceState(history.state, '', url.pathname + url.search + url.hash)
    }
  }, [])

  const value = useMemo(() => ({ locale, t: createT(locale), setLocale }), [locale, setLocale])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): Ctx {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n: no <I18nProvider> above this component')
  return ctx
}

/** Splits a message on `{name}` placeholders and puts React nodes in their place: rich(t('k'), { hash: <code>#</code> }). */
export function rich(text: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return text.split(/(\{\w+\})/).map((part, i) => {
    const m = /^\{(\w+)\}$/.exec(part)
    const name = m?.[1]
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed message never reorder
    return name && name in nodes ? <span key={i}>{nodes[name]}</span> : part
  })
}

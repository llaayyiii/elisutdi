'use client'
// Client side of the catalog. The root layout provides the root areas; <I18nScope> adds a persona area below it.
import { createContext, type ReactNode, useContext, useMemo } from 'react'
import { type Catalog, createT, type Locale } from './core.ts'
import { type Format, makeFormat } from './format.ts'
import type { Messages, T } from './messages/index.ts'

type Ctx = { locale: Locale; messages: Catalog; t: T; f: Format }
const I18nContext = createContext<Ctx | null>(null)

/** Provides `messages` (flat, one locale), on top of whatever an outer provider already gave. */
export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Catalog; children: ReactNode }) {
  const outer = useContext(I18nContext)
  const value = useMemo(() => {
    const all = outer ? { ...outer.messages, ...messages } : messages
    return { locale, messages: all, t: createT<Messages>(all, locale), f: makeFormat(locale) }
  }, [outer, locale, messages])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): Ctx {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n: no <I18nProvider> above this component')
  return ctx
}

export const useT = () => useI18n().t
export const useFormat = () => useI18n().f
export const useLocale = () => useI18n().locale

// The message catalog's types and the translator. Isomorphic: no React, no Next, no cookies, so server code, client
// code and node:test can all import it. How to add strings: docs/i18n.md.

export const LOCALES = ['en', 'id'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'en'
export const isLocale = (v: unknown): v is Locale => (LOCALES as readonly unknown[]).includes(v)

/** A message that changes with a count: `{ one: '{count} row', other: '{count} rows' }`. Indonesian repeats the same text. */
export type Plural = { one: string; other: string }
export type Leaf = string | Plural
export type Catalog = Record<string, Leaf>

/** The Indonesian side of a section: exactly the English keys (missing or extra keys fail typecheck), any text. */
export type Mirror<E> = { [K in keyof E]: E[K] extends string ? string : Plural }

/** One catalog section, English and Indonesian side by side. English is the source of truth for keys and placeholders. */
export type Section<E = Catalog> = { en: E; id: Mirror<E> }

/** Declares a section. `const` keeps the English texts literal so `t()` knows each message's `{placeholders}`. */
export const defineMessages = <const E extends Catalog>(section: { en: E; id: Mirror<E> }): Section<E> => section

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never
type Merged<S extends Section<object>[]> = UnionToIntersection<S[number]['en']>

/** Joins sections into one area or one catalog. A key defined twice throws at import time (tests and builds catch it). */
export function mergeMessages<const S extends Section<object>[]>(...sections: S): Section<Merged<S>> {
  const en: Catalog = {}
  const id: Catalog = {}
  for (const s of sections) {
    for (const [k, v] of Object.entries(s.en as Catalog)) {
      if (k in en) throw new Error(`i18n: key "${k}" is defined twice`)
      en[k] = v
    }
    Object.assign(id, s.id)
  }
  return { en, id } as unknown as Section<Merged<S>>
}

// --- placeholders -------------------------------------------------------------------------------------------------

/** Names inside `{…}` in a literal message: 'Hi {name}, {n} left' → 'name' | 'n'. */
export type VarsOf<S> = S extends `${string}{${infer V}}${infer Rest}` ? V | VarsOf<Rest> : never
export type LeafVars<L> = L extends string ? VarsOf<L> : L extends { other: infer O } ? 'count' | VarsOf<O> : never
export type VarValue = string | number
/** `t()`'s second argument: required when the message has placeholders (or is a plural), absent otherwise. */
export type VarsArg<C, K extends keyof C> = [LeafVars<C[K]>] extends [never] ? [vars?: undefined] : [vars: Record<LeafVars<C[K]>, VarValue>]

export type TFunction<C> = <K extends keyof C & string>(key: K, ...vars: VarsArg<C, K>) => string

const PLACEHOLDER = /\{(\w+)\}/g

/** Fills `{name}` placeholders; numbers are formatted for the locale. A missing value leaves the placeholder visible. */
export function interpolate(text: string, vars: Record<string, VarValue> | undefined, locale: Locale): string {
  if (!vars) return text
  const nf = new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-US')
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const v = vars[name]
    if (v === undefined) return whole
    return typeof v === 'number' ? nf.format(v) : v
  })
}

/** The translator over one locale's flat messages. Unknown keys come back as the key itself, so a gap is visible, not blank. */
export function createT<C>(messages: Record<string, Leaf>, locale: Locale): TFunction<C> {
  const rules = new Intl.PluralRules(locale === 'id' ? 'id-ID' : 'en-US')
  return ((key: string, vars?: Record<string, VarValue>) => {
    const leaf = messages[key]
    if (leaf === undefined) {
      if (process.env.NODE_ENV !== 'production') console.error(`i18n: missing message "${key}" (${locale})`)
      return key
    }
    if (typeof leaf === 'string') return interpolate(leaf, vars, locale)
    const count = Number(vars?.count ?? 0)
    return interpolate(rules.select(count) === 'one' ? leaf.one : leaf.other, vars, locale)
  }) as TFunction<C>
}

/** The placeholders a message uses, for the parity test. */
export const placeholdersOf = (leaf: Leaf) =>
  [...new Set([...(typeof leaf === 'string' ? leaf : `${leaf.one} ${leaf.other}`).matchAll(PLACEHOLDER)].map(m => m[1]))].sort()

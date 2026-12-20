// The whole catalog. Areas in ROOT_AREAS reach client components everywhere; the persona areas reach client components
// only below an <I18nScope areas={[...]}> (see lib/i18n/scope.tsx). Server code always has every area.
import { type Catalog, type Leaf, type LeafVars, type Locale, mergeMessages, type TFunction } from '../core.ts'
import auth from './auth.ts'
import common from './common/index.ts'
import documents from './documents/index.ts'
import errors from './errors.ts'
import kampus from './kampus/index.ts'
import mahasiswa from './mahasiswa/index.ts'
import pemerintah from './pemerintah/index.ts'
import publik from './publik/index.ts'
import shell from './shell.ts'

export const AREAS = { shell, common, auth, errors, documents, kampus, pemerintah, mahasiswa, publik } as const
export type Area = keyof typeof AREAS
/** Sent to the browser on every page (keep them small): the frame and the shared components. */
export const ROOT_AREAS: Area[] = ['shell', 'common', 'auth', 'errors', 'documents']

export const messages = mergeMessages(shell, common, auth, errors, documents, kampus, pemerintah, mahasiswa, publik)
export type Messages = typeof messages.en
export type MsgKey = keyof Messages & string
export type T = TFunction<Messages>
/** Keys of messages without placeholders: the type for a key kept in data (nav entries, option lists) and passed to t(). */
export type PlainKey = { [K in MsgKey]: [LeafVars<Messages[K]>] extends [never] ? K : never }[MsgKey]

/** One locale's messages of some areas, flat, for a client provider. */
/** Sections only server code reads (export files); never sent to the browser. */
const SERVER_ONLY = ['documents.reports.']

export function pickAreas(locale: Locale, areas: readonly Area[]): Catalog {
  const out: Record<string, Leaf> = {}
  for (const a of areas)
    for (const [k, v] of Object.entries((AREAS[a] as unknown as Record<Locale, Catalog>)[locale]))
      if (!SERVER_ONLY.some(p => k.startsWith(p))) out[k] = v
  return out
}

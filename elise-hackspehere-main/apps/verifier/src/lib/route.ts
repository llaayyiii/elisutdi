// Which view a URL shows, where the app root is, and how a pasted link becomes a verifier link.
// Pages live at <root>, <root>nilai/, <root>ijazah/, <root>dokumen/, <root>kwitansi/, <root>ktm/ so any static host serves them without
// rewrite rules. The proof package is always the URL fragment, which the browser never sends to a server.
import { credentialErrorText, decodeCardPackage, decodeDiplomaPackage, decodeGradePackage, decodeKwitansi } from '@elise/credentials'
import { createT, type Locale } from './i18n.ts'

export type View = 'beranda' | 'nilai' | 'ijazah' | 'dokumen' | 'kwitansi' | 'ktm'
export type PackageKind = 'nilai' | 'ijazah' | 'kwitansi' | 'ktm'

const PAGE = /(?:^|\/)(nilai|ijazah|dokumen|kwitansi|ktm)(?:\/(?:index\.html)?)?$/

export function viewOfPath(pathname: string): View {
  return (PAGE.exec(pathname)?.[1] as View | undefined) ?? 'beranda'
}

/** The directory the app is served from, ending in "/", whichever page is open. */
export function appRoot(pathname: string): string {
  const base = pathname.replace(PAGE, '').replace(/index\.html$/, '')
  return base.endsWith('/') ? base : `${base}/`
}

/** The package part of a link or fragment ("" when there is none). */
export const fragmentOf = (input: string) => {
  const s = input.trim()
  const i = s.indexOf('#')
  return (i >= 0 ? s.slice(i + 1) : s).trim()
}

export type Detected = { kind: PackageKind; fragment: string } | { kind: 'error'; message: string }

/** Recognises a grade, diploma, kwitansi or KTM package in a full link or a bare fragment; errors are in `locale`. */
export function detectPackage(input: string, locale: Locale = 'en'): Detected {
  const t = createT(locale)
  const decodeError = (m: string): Detected => ({ kind: 'error', message: `${credentialErrorText(m, locale)}.` })
  const fragment = fragmentOf(input)
  if (!fragment) return { kind: 'error', message: t('paste.empty') }
  try {
    decodeGradePackage(fragment)
    return { kind: 'nilai', fragment }
  } catch {}
  try {
    decodeCardPackage(fragment)
    return { kind: 'ktm', fragment }
  } catch (e) {
    const m = (e as Error).message
    if (/Versi paket KTM tidak dikenal|Paket KTM tidak lengkap/.test(m)) return decodeError(m)
  }
  try {
    decodeKwitansi(fragment)
    return { kind: 'kwitansi', fragment }
  } catch (e) {
    const m = (e as Error).message
    if (/Versi kwitansi tidak dikenal|Kwitansi tidak lengkap/.test(m)) return decodeError(m)
  }
  try {
    decodeDiplomaPackage(fragment)
    return { kind: 'ijazah', fragment }
  } catch (e) {
    const m = (e as Error).message
    if (/Versi paket ijazah tidak dikenal|tidak lengkap/.test(m)) return decodeError(m)
  }
  return { kind: 'error', message: t('paste.unknown') }
}

/** The view to render: a recognised package in the fragment wins over the page it was opened on. */
export function resolveView(pathname: string, hash: string): View {
  const fragment = hash.replace(/^#/, '')
  if (fragment) {
    const d = detectPackage(fragment)
    if (d.kind !== 'error') return d.kind
  }
  return viewOfPath(pathname)
}

export const linkFor = (root: string, view: View, fragment = '') =>
  `${root}${view === 'beranda' ? '' : `${view}/`}${fragment ? `#${fragment}` : ''}`

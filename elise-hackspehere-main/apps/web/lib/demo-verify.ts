// Short, scannable QR URLs and public read-only data for the demo simulation verification page
// (/verifikasi/demo/[kind]/[id]). Used ONLY when demoSimActive() === true so phone cameras scan a
// crisp Version 3-5 QR code instead of a dense Version 25+ cryptographic fragment that verify.utdi.me
// would reject anyway (since no real blockchain is connected on Vercel).
import { CARD_FIELDS, type CardField } from '@elise/credentials'
import { demoCardDetail, demoDiplomaDetail, KSA, KSB } from './demo-mode.ts'
import type { PortalUser } from './permissions.ts'

export type DemoVerifyKind = 'ijazah' | 'ktm'

/** Builds a short, scannable URL for the public demo verification page. */
export function demoVerifyLink(
  origin: string,
  kind: DemoVerifyKind,
  id: number,
  options?: { courses?: readonly string[]; fields?: readonly CardField[] },
): string {
  const base = origin.replace(/\/+$/, '')
  const url = `${base}/verifikasi/demo/${kind}/${id}`
  if (kind === 'ijazah' && options?.courses?.length) return `${url}?c=${encodeURIComponent(options.courses.join(','))}`
  if (kind === 'ktm' && options?.fields?.length) return `${url}?f=${encodeURIComponent(options.fields.join(','))}`
  return url
}

/** Parses chosen course codes from `?c=IF4101,IF3204` against what the diploma actually contains. */
export function parseCoursesParam(raw: string | string[] | undefined, allowed: readonly string[]): string[] {
  const text = Array.isArray(raw) ? raw.join(',') : (raw ?? '')
  if (!text.trim()) return []
  const want = new Set(
    text
      .split(',')
      .map(s => s.trim().toUpperCase())
      .filter(Boolean),
  )
  return allowed.filter(code => want.has(code.toUpperCase()))
}

/** Parses chosen KTM fields from `?f=nama,prodi,…` against valid CARD_FIELDS. */
export function parseCardFieldsParam(raw: string | string[] | undefined): CardField[] {
  const text = Array.isArray(raw) ? raw.join(',') : (raw ?? '')
  if (!text.trim()) return ['nama', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto']
  const want = new Set(
    text
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean),
  )
  return CARD_FIELDS.filter(f => want.has(f))
}

const viewerFor = (program: string): PortalUser => ({
  id: 0,
  login: 'demo-verifier',
  name: 'Public Demo Verifier',
  role: 'admin',
  program,
  nim: null,
  agency: null,
  wallet: null,
  superadmin: false,
})

export function lookupDemoDiploma(id: number) {
  const res = demoDiplomaDetail(viewerFor(KSA), id)
  return res.ok ? res.data : null
}

export function lookupDemoCard(id: number) {
  for (const program of [KSA, KSB]) {
    const res = demoCardDetail(viewerFor(program), id)
    if (res.ok) return { ...res.data, program }
  }
  return null
}

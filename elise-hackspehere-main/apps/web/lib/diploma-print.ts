// What a printed diploma says, as plain data: the A4 landscape sheet (campus, graduate, degree, programme, yudisium
// semester, GPA, date, number, issuer, the verifier link carrying exactly the courses the holder chose) and the optional
// transcript pages listing only those courses. components/diploma-sheet.tsx draws it; the same data is printed,
// rasterised for the PDF, and checked by the unit tests. Values and words are in the language of the `t`/`f` passed in.
// Pure and browser-safe.
import { type DiplomaPackage, selectDisclosures } from '@elise/credentials'
import type { Format } from './i18n/format.ts'
import type { T } from './i18n/messages/index.ts'
import { diplomaLink } from './links.ts'

/** The translator and formatter of the language the sheet is printed in. */
export type SheetI18n = { t: T; f: Format }

export type TranscriptRow = { semester: string; code: string; title: string; credits: number; letter: string; score: string }

export type DiplomaSheet = {
  tokenId: number
  campus: string
  awardingBody: string
  name: string
  /** the full title the campus signed, e.g. "Sarjana Komputer (S1 Informatika)" */
  title: string
  degree: string
  programme: string
  yudisium: string
  gpa: string
  credits: number
  issuedOn: string
  /** "did:ethr:0x…" of the campus key that signed the diploma */
  issuer: string
  issuerShort: string
  /** the verifier link with the chosen courses (what the QR holds) */
  link: string
  /** a readable form of the link for paper: host, path and the start and end of the proof package */
  shortLink: string
  courseCount: number
  revealed: TranscriptRow[]
  /** courses left closed: only their count shows */
  hidden: number
  /** how a reader checks the paper */
  howToVerify: string
}

/** Rows per transcript page (A4 portrait at the sheet's type size). */
export const TRANSCRIPT_ROWS_PER_PAGE = 24

/** "Sarjana Komputer (S1 Informatika)" → degree "Sarjana Komputer", programme "S1 Informatika"; no brackets → both the title. */
export function splitTitle(title: string): { degree: string; programme: string } {
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(title.trim())
  return m?.[1] && m[2] ? { degree: m[1], programme: m[2] } : { degree: title.trim(), programme: title.trim() }
}

/** "http://127.0.0.1:4700/ijazah/#AbCd…xyz" → "127.0.0.1:4700/ijazah/#AbCdEfGh…uvwxyz". */
export function shortLink(link: string, head = 10, tail = 6) {
  const [base = link, fragment = ''] = link.split('#')
  const host = base.replace(/^https?:\/\//, '')
  if (!fragment) return host
  return fragment.length <= head + tail + 1 ? `${host}#${fragment}` : `${host}#${fragment.slice(0, head)}…${fragment.slice(-tail)}`
}

const shortDid = (did: string) => {
  const addr = did.split(':').at(-1) ?? did
  return addr.length > 20 ? `${did.slice(0, did.length - addr.length)}${addr.slice(0, 8)}…${addr.slice(-6)}` : did
}

/** The printed diploma for `pkg` with the courses at `keep` (indices into `pkg.disclosures`) revealed. */
export function diplomaSheet(pkg: DiplomaPackage, keep: readonly number[], verifierUrl: string, { t, f }: SheetI18n): DiplomaSheet {
  const chosen = [...new Set(keep)].filter(i => i >= 0 && i < pkg.disclosures.length).sort((a, b) => a - b)
  const shared = selectDisclosures(pkg, chosen)
  const link = diplomaLink(verifierUrl, shared)
  const { vc } = pkg
  const s = vc.credentialSubject
  const { degree, programme } = splitTitle(s.achieved.title)
  const revealed = shared.disclosures
    .map(d => ({
      semesterId: d.semesterId,
      row: {
        semester: f.semester(d.semesterId),
        code: d.record.courseCode,
        title: d.title,
        credits: d.record.credits,
        letter: d.record.letterGrade,
        score: f.scoreX100(d.record.scoreX100),
      },
    }))
    .sort((a, b) => a.semesterId - b.semesterId || a.row.code.localeCompare(b.row.code))
    .map(x => x.row)
  const issued = new Date(vc.validFrom)
  return {
    tokenId: pkg.tokenId,
    campus: vc.issuer.name,
    awardingBody: s.achieved.awardingBody,
    name: s.name,
    title: s.achieved.title,
    degree,
    programme,
    yudisium: f.semester(s.achieved.semesterId),
    gpa: f.gpa(s.achieved.gpa),
    credits: s.achieved.credits,
    issuedOn: Number.isNaN(issued.getTime()) ? vc.validFrom : f.longDate(issued),
    issuer: vc.issuer.id,
    issuerShort: shortDid(vc.issuer.id),
    link,
    shortLink: shortLink(link),
    courseCount: s.achieved.courseCount,
    revealed,
    hidden: Math.max(0, s.achieved.courseCount - revealed.length),
    howToVerify: t('documents.diploma.howTo'),
  }
}

/** The revealed courses split into transcript pages; no pages when none are revealed. */
export function transcriptPages(sheet: Pick<DiplomaSheet, 'revealed'>, perPage = TRANSCRIPT_ROWS_PER_PAGE): TranscriptRow[][] {
  const pages: TranscriptRow[][] = []
  for (let i = 0; i < sheet.revealed.length; i += perPage) pages.push(sheet.revealed.slice(i, i + perPage))
  return pages
}

/** Sum of credits of the revealed courses. */
export const revealedCredits = (sheet: Pick<DiplomaSheet, 'revealed'>) => sheet.revealed.reduce((n, r) => n + r.credits, 0)

/** "Diploma-<name>-<number>.pdf" ("Ijazah-…" in Indonesian) with only filename-safe characters. */
export const diplomaFileName = (sheet: Pick<DiplomaSheet, 'name' | 'tokenId'>, t: T) =>
  t('documents.diploma.fileName', {
    name: sheet.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, ''),
    number: String(sheet.tokenId),
  })

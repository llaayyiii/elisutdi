// Single-course grade proof that a student shares as a link or QR: `<verifier url>/nilai/#<base64url(JSON)>`.
// It carries one reported record (salted NIM hash, no name or NIM) and its Merkle proof against the semester
// report of one program. The verifier recomputes the leaf from the record itself, so only a real reported grade
// can pass, and decides with the on-chain history of that program/semester.

import type { Status } from '@elise/chain'
import type { Hex } from 'viem'
import { asObject, decodeJson, encodeJson, isIntIn } from './base64url.ts'
import { recordLeaf, verifyMerkle } from './disclosure.ts'
import { type Locale, REPORT_STATUS } from './labels.ts'
import { isHex32, isProof, isReportRecord } from './package.ts'
import {
  type Agreement,
  anchoredContradiction,
  anchoredPending,
  anchoredProven,
  type ProofTrail,
  type ProvenAt,
  proofTrail,
  sameHex,
  sealedCheck,
} from './proof.ts'
import type { ReportRecord } from './vc.ts'

export type GradePackage = {
  t: 'nilai'
  v: 1
  programId: Hex
  semesterId: number
  record: ReportRecord
  proof: Hex[]
  /** course name as the holder labelled it; not part of the proof */
  title?: string
}

type Leaf = readonly [Hex, string, number, string, number, number]

/** From the campus-adapter `GET /proof` response (`{programId, semesterId, fields, proof}`). */
export function gradePackageFromProof(p: { programId: Hex; semesterId: number; fields: Leaf; proof: Hex[] }, title?: string): GradePackage {
  const [nimHash, courseCode, credits, letterGrade, scoreX100, version] = p.fields
  const pkg: GradePackage = {
    t: 'nilai',
    v: 1,
    programId: p.programId,
    semesterId: p.semesterId,
    record: { nimHash, courseCode, credits, letterGrade, scoreX100, version },
    proof: p.proof,
  }
  return title?.trim() ? { ...pkg, title: title.trim() } : pkg
}

export const encodeGradePackage = (p: GradePackage) => encodeJson(p)

/** Accepts the bare fragment or a full link. Throws on anything that is not a complete grade package. */
export function decodeGradePackage(input: string): GradePackage {
  let raw: unknown
  try {
    raw = decodeJson(input)
  } catch {
    throw new Error('Bukan bukti nilai ELISE, atau terpotong saat disalin')
  }
  const p = asObject(raw)
  if (p.t !== 'nilai') throw new Error('Bukan bukti nilai ELISE')
  if (p.v !== 1) throw new Error(`Versi bukti nilai tidak dikenal: ${String(p.v)}`)
  const r = p.record
  const ok =
    isHex32(p.programId) &&
    isIntIn(p.semesterId, 1, 0xffffffff) &&
    isReportRecord(r) &&
    isIntIn(r.credits, 0, 0xff) &&
    isIntIn(r.scoreX100, 0, 10000) &&
    isIntIn(r.version, 0, 0xffffffff) &&
    isProof(p.proof) &&
    (p.title === undefined || typeof p.title === 'string')
  if (!ok) throw new Error('Bukti nilai tidak lengkap')
  return raw as GradePackage
}

/** The program/semester report as stored in AcademicAnchor at a trusted block (@elise/stateproof proveReport). */
export type ProvenReportRead = ProvenAt<{ status: Status; alignedRoot: Hex; issuer: { root: Hex }[]; authority: { root: Hex }[] }>

/** AcademicAnchor reads for the package's program/semester, plus `verifyRecord` evaluated by the contract. */
export type GradeChainReads = {
  status: Status
  alignedRoot: Hex
  issuerRoots: Hex[]
  authorityRoots: Hex[]
  /** AcademicAnchor.verifyRecord(programId, semesterId, record, proof) */
  contract: boolean
  /** optional: the report proven at the latest block anchored on the public chain; without it the `anchored` check is left out */
  anchored?: ProvenReportRead
  /** optional: the report proven at the latest validator-sealed block, for a grade the anchored block does not cover yet */
  sealed?: ProvenReportRead
}

export type GradeCheckId = 'agreed' | 'current' | 'contract' | 'semester' | 'anchored' | 'sealed'
/** `detail` is plain language for the page; `tech` names the contract reads behind it (the page's "Rincian teknis"). */
export type GradeCheck = { id: GradeCheckId; status: 'ok' | 'warn' | 'fail'; detail: string; tech?: string }

/**
 * - `valid`: the record is in the report both sides agree on now
 * - `revised`: it was in an agreed report, but that semester was reported again later with a different root
 * - `reported`: the campus reported it, PDDikti never agreed to that report
 * - `unknown`: the proof reaches no reported root
 * - `invalid`: the report proven at the anchored block contradicts the consortium RPC's answer
 */
export type GradeOutcome = 'valid' | 'revised' | 'reported' | 'unknown' | 'invalid'

export type GradeVerification = {
  outcome: GradeOutcome
  valid: boolean
  /**
   * `valid`, but the report is not proven at the block anchored on the public chain (no proof, proof unavailable, or
   * reported after the last anchor): "Terverifikasi — menunggu anchor". Always false for any other outcome.
   */
  provisional: boolean
  leaf: Hex
  status: Status
  checks: GradeCheck[]
  trail: ProofTrail
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const ZERO = /^0x0{64}$/

type ReportView = { alignedRoot: Hex; issuerRoots: Hex[]; authorityRoots: Hex[]; contract: boolean }

/** The outcome a report gives the record (the decision verifyGradePackage makes, without the anchored proof). */
function gradeOutcome(
  leaf: Hex,
  proof: Hex[],
  r: ReportView,
): { outcome: Exclude<GradeOutcome, 'invalid'>; reported: Hex[]; agreed: boolean; current: boolean } {
  const reaches = (root: Hex) => verifyMerkle(root, leaf, proof)
  const reported = r.issuerRoots.filter(reaches)
  const agreed = reported.some(x => r.authorityRoots.some(a => eq(a, x)))
  const current = !ZERO.test(r.alignedRoot) && reaches(r.alignedRoot)
  const outcome = current && r.contract ? 'valid' : agreed ? 'revised' : reported.length ? 'reported' : 'unknown'
  return { outcome, reported, agreed, current }
}

/** A proven report as the live reads see it; the contract's verifyRecord is the Merkle check against alignedRoot. */
function provenView(p: Extract<ProvenReportRead, { state: 'proven' }>, leaf: Hex, proof: Hex[]): ReportView {
  const alignedRoot = p.alignedRoot
  return {
    alignedRoot,
    issuerRoots: p.issuer.map(e => e.root),
    authorityRoots: p.authority.map(e => e.root),
    contract: !ZERO.test(alignedRoot) && verifyMerkle(alignedRoot, leaf, proof),
  }
}

/** Histories only grow and alignedRoot never returns to zero: anything else at the proven block is a contradiction. */
function reportAgreement(proven: ReportView, live: GradeChainReads): Agreement {
  const prefix = (p: Hex[], l: Hex[]) => p.length <= l.length && p.every((x, i) => sameHex(x, l[i] as Hex))
  if (!prefix(proven.issuerRoots, live.issuerRoots) || !prefix(proven.authorityRoots, live.authorityRoots)) return 'differs'
  if (!ZERO.test(proven.alignedRoot) && ZERO.test(live.alignedRoot)) return 'differs'
  const same =
    proven.issuerRoots.length === live.issuerRoots.length &&
    proven.authorityRoots.length === live.authorityRoots.length &&
    eq(proven.alignedRoot, live.alignedRoot)
  return same ? 'match' : 'behind'
}

/** `detail` is in `locale` (Indonesian unless given); `tech` stays as it is. */
export function verifyGradePackage(pkg: GradePackage, reads: GradeChainReads, locale: Locale = 'id'): GradeVerification {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const leaf = recordLeaf(pkg.record)
  const live = gradeOutcome(leaf, pkg.proof, reads)
  const { reported, agreed, current } = live
  let outcome: GradeOutcome = live.outcome

  const checks: GradeCheck[] = []
  const add = (id: GradeCheckId, status: GradeCheck['status'], detail: string, tech?: string) =>
    checks.push(tech ? { id, status, detail, tech } : { id, status, detail })

  const agreedTech = 'Bukti Merkle mencapai root di AcademicAnchor.history: root kampus (issuer) dan root PDDikti (authority)'
  if (agreed || current)
    add(
      'agreed',
      'ok',
      L(
        'Nilai ini ada di laporan yang dikirim kampus dan diperiksa PDDikti dengan hasil yang sama',
        'This grade is in the report the campus sent and PDDikti checked with the same result',
      ),
      agreedTech,
    )
  else if (reported.length)
    add(
      'agreed',
      'fail',
      L(
        'Nilai ini hanya ada di laporan kampus yang tidak pernah disetujui PDDikti',
        'This grade is only in a campus report that PDDikti never approved',
      ),
      agreedTech,
    )
  else
    add(
      'agreed',
      'fail',
      L(
        'Bukti ini tidak cocok dengan laporan mana pun yang pernah dikirim untuk semester ini',
        'This proof does not match any report ever sent for this semester',
      ),
      agreedTech,
    )

  if (current)
    add(
      'current',
      'ok',
      L('Laporan itu adalah versi yang berlaku sekarang', 'That report is the current version'),
      'Bukti mencapai AcademicAnchor.alignedRoot saat ini',
    )
  else if (agreed)
    add(
      'current',
      'fail',
      L(
        'Laporan semester ini sudah direvisi setelahnya; nilai ini tidak ada di versi yang berlaku',
        'This semester report was revised later; this grade is not in the current version',
      ),
    )
  else
    add(
      'current',
      'fail',
      ZERO.test(reads.alignedRoot)
        ? L('Belum ada laporan yang disepakati untuk semester ini', 'There is no agreed report for this semester yet')
        : L('Nilai ini tidak ada di laporan yang berlaku', 'This grade is not in the current report'),
    )

  const contractTech = 'AcademicAnchor.verifyRecord(programId, semesterId, record, proof) menghitung leaf di kontrak'
  if (reads.contract)
    add(
      'contract',
      'ok',
      L(
        'Jaringan ELISE menghitung ulang nilai ini sendiri dan menerimanya',
        'The ELISE network recomputed this grade itself and accepted it',
      ),
      contractTech,
    )
  else
    add(
      'contract',
      current ? 'fail' : 'warn',
      L(
        'Jaringan ELISE tidak menerima nilai ini terhadap laporan yang berlaku',
        'The ELISE network does not accept this grade against the current report',
      ),
      contractTech,
    )

  const statusTech = `AcademicAnchor.status = ${REPORT_STATUS[reads.status].code}`
  if (reads.status === 'SELARAS')
    add(
      'semester',
      'ok',
      L(
        'Laporan semester ini terverifikasi: kampus dan PDDikti mencatat sidik jari laporan yang sama',
        'This semester report is verified: the campus and PDDikti recorded the same report fingerprint',
      ),
      statusTech,
    )
  else if (reads.status === 'SELISIH')
    add(
      'semester',
      'warn',
      L(
        'Laporan semester ini berstatus data berbeda (ada revisi yang belum diperiksa PDDikti); yang berlaku tetap versi terakhir yang terverifikasi',
        'This semester report has differing data (a revision PDDikti has not checked yet); the last verified version still applies',
      ),
      statusTech,
    )
  else
    add(
      'semester',
      'warn',
      L('Laporan semester ini masih menunggu pemeriksaan PDDikti', 'This semester report is still awaiting the PDDikti check'),
      statusTech,
    )

  // the anchored proof: the same decision over the report as the public chain's anchored block holds it
  const a = reads.anchored
  let anchoredOk = false
  if (a?.state === 'unavailable') add('anchored', ...spread(anchoredPending(a, locale)))
  else if (a) {
    const view = provenView(a, leaf, pkg.proof)
    const tech = `AcademicAnchor (riwayat, ronde, alignedRoot) program/semester ini dibuktikan dengan eth_getProof di blok konsorsium #${a.blockNumber}, yang hash-nya tercatat di AnchorRegistry chain publik`
    if (reportAgreement(view, reads) === 'differs') {
      add('anchored', ...spread(anchoredContradiction(a.blockNumber, tech, locale)))
      outcome = 'invalid'
    } else if (gradeOutcome(leaf, pkg.proof, view).outcome === live.outcome) {
      add('anchored', ...spread(anchoredProven(a.blockNumber, tech, locale)))
      anchoredOk = true
    } else add('anchored', ...spread(anchoredPending(a, locale)))
  }
  const s = reads.sealed
  const holds = s?.state === 'proven' && gradeOutcome(leaf, pkg.proof, provenView(s, leaf, pkg.proof)).outcome === live.outcome
  const seal = sealedCheck(a, anchoredOk, s, holds, locale)
  if (seal) add('sealed', ...spread(seal))

  const valid = outcome === 'valid'
  return {
    outcome,
    valid,
    provisional: valid && !anchoredOk,
    leaf,
    status: reads.status,
    checks,
    trail: proofTrail(a, s, holds),
  }
}

const spread = (c: { status: GradeCheck['status']; detail: string; tech?: string }) => [c.status, c.detail, c.tech] as const

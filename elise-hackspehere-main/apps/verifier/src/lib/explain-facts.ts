// What "Jelaskan hasil ini / Explain this result" sends: the structured outcome of a check the page already made,
// never the package. Only check ids and their marks, the outcome, a few dates, and the issuing institution as this
// page's config.json names it. No name, NIM, grade, course, amount, link, hash or salt.
import type {
  CardVerification,
  DiplomaPackage,
  DiplomaVerification,
  DocumentAssessment,
  ExplainFacts,
  GradeVerification,
  KwitansiPackage,
  KwitansiVerification,
} from '@elise/credentials'
import { programIdOfCode } from '@elise/credentials'
import { findProgram, type Program } from './config.ts'
import { type AnchoredInput, diplomaClaimsVerified } from './explain.ts'

type Programs = { programs: Program[] }

/** YYYY-MM-DD in Jakarta time. */
export const isoDay = (unix: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(unix * 1000),
  )

/** "Kampus · Prodi" from config.json, or null when this network does not name the program. */
export function issuerOf(cfg: Programs, programId: string | null | undefined): string | null {
  if (!programId) return null
  const p = findProgram(cfg, programId)
  return p ? `${p.campus} · ${p.prodi}` : null
}

const marks = (checks: { id: string; status: 'ok' | 'warn' | 'fail' }[]) => checks.map(c => ({ id: c.id, status: c.status }))

export function diplomaFacts(cfg: Programs, pkg: DiplomaPackage, r: DiplomaVerification, anchored: AnchoredInput): ExplainFacts {
  const failed = (id: string) => r.checks.some(c => c.id === id && c.status === 'fail')
  const outcome = r.outcome
  const checks: ExplainFacts['checks'] = marks(r.checks)
  if (anchored.state === 'checking' && !failed('found') && !checks.some(c => c.id === 'anchored'))
    checks.push({ id: 'anchored', status: 'pending' })
  const verified = diplomaClaimsVerified(r)
  const day = verified ? /^\d{4}-\d{2}-\d{2}/.exec(pkg.vc.validFrom)?.[0] : undefined
  return {
    kind: 'ijazah',
    outcome,
    checks,
    dates: day ? { issuedAt: day } : {},
    issuer: verified ? issuerOf(cfg, pkg.vc.credentialSubject.elise.programId) : null,
  }
}

export const gradeFacts = (cfg: Programs, programId: string, r: GradeVerification): ExplainFacts => ({
  kind: 'nilai',
  outcome: r.provisional ? 'provisional' : r.outcome,
  checks: marks(r.checks),
  dates: {},
  issuer: issuerOf(cfg, programId),
})

export function cardFacts(cfg: Programs, r: CardVerification): ExplainFacts {
  const c = r.card
  const dates: ExplainFacts['dates'] = {}
  if (c) {
    if (c.issuedAt) dates.issuedAt = isoDay(c.issuedAt)
    if (c.validUntil) dates.validUntil = isoDay(c.validUntil)
    if (c.revokedAt) dates.revokedAt = isoDay(c.revokedAt)
  }
  // an active card not yet proven at the anchored block is explained as awaiting the anchor, never as plainly active
  const outcome = r.provisional ? 'provisional' : r.outcome
  return { kind: 'ktm', outcome, checks: marks(r.checks), dates, issuer: issuerOf(cfg, c?.programId) }
}

export function kwitansiFacts(cfg: Programs, pkg: KwitansiPackage, r: KwitansiVerification): ExplainFacts {
  const dates: ExplainFacts['dates'] = {}
  const bank = r.checks.find(c => c.id === 'bank')?.at
  const campus = r.checks.find(c => c.id === 'campus')?.at
  if (bank) dates.paidAt = isoDay(bank)
  if (campus) dates.bookedAt = isoDay(campus)
  return {
    kind: 'kwitansi',
    // a valid receipt not yet proven at the anchored block is explained as awaiting the anchor
    outcome: r.provisional ? 'provisional' : r.outcome,
    checks: marks(r.checks),
    dates,
    // a fund's payer is printed by the holder and not covered by a hash, so it is not named
    issuer: pkg.kind === 'dana' ? null : issuerOf(cfg, programIdOfCode(pkg.payment.program)),
  }
}

export function documentFacts(cfg: Programs, a: DocumentAssessment): ExplainFacts {
  const found = a.records.length > 0
  const checks: ExplainFacts['checks'] = [{ id: 'recorded', status: found ? 'ok' : 'fail' }]
  if (found) {
    checks.push({ id: 'notRevoked', status: a.active > 0 ? 'ok' : 'fail' })
    checks.push({ id: 'singleIssuer', status: a.multipleClaims ? 'warn' : 'ok' })
    if (a.anchored) checks.push({ id: 'anchored', status: a.anchored.status })
    if (a.sealed) checks.push({ id: 'sealed', status: a.sealed.status })
  }
  const first = a.records[0]
  const revoked = a.records.every(r => r.revoked)
  return {
    kind: 'dokumen',
    outcome: a.provisional ? 'provisional' : a.outcome,
    checks,
    dates: first ? { recordedAt: isoDay(first.recordedAt) } : {},
    issuer: found && !a.multipleClaims && !revoked ? issuerOf(cfg, first?.programId) : null,
  }
}

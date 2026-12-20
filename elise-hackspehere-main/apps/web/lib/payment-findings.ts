// One definition of every payment finding, shared by the campus book and the government audit: the stat cards, the
// filter chips and the badges on each row all count the same thing. A receipt can carry several findings at once (a
// double charge that was refunded is both), so chips count membership, not a single "worst" finding.

import type { T } from './i18n/messages/index.ts'

type FlagLike = { kind: string }

export type FindingInput = {
  /** PaymentLedger state as the page reads it */
  state: string
  /** an open double charge: the same fee for the same student and semester still paid more than once */
  doubleCharged: boolean
  /** the bank's flags for this receipt (BAYAR_GANDA is raised at settlement and stays after a refund) */
  flags: readonly FlagLike[]
  /** a refund on PaymentLedger (or requested from the bank) */
  refunded: boolean
}

export const FINDINGS = ['TIDAK_DIBUKUKAN', 'TANPA_BANK', 'BAYAR_GANDA', 'REFUND', 'TARIF', 'BERSIH'] as const
export type Finding = (typeof FINDINGS)[number]

/** The finding in words, for the locale of `t` (common.payments.finding.*). */
export const findingLabel = (t: T, f: Finding) => t(`common.payments.finding.${f}`)

/** Bank settled it, the campus never booked it. */
export const isHidden = (r: Pick<FindingInput, 'state'>) => r.state === 'TIDAK DICATAT KAMPUS'

/** Part of the same fee charged twice, whether or not it has been refunded since. */
export const isDoubleCharge = (r: Pick<FindingInput, 'doubleCharged' | 'flags'>) =>
  r.doubleCharged || r.flags.some(f => f.kind === 'BAYAR_GANDA')

export const isTariffIssue = (r: Pick<FindingInput, 'flags'>) => r.flags.some(f => f.kind !== 'BAYAR_GANDA')

/** Every finding of one receipt; BERSIH only when it has none. */
export function findingsOf(r: FindingInput): Finding[] {
  const out: Finding[] = []
  if (isHidden(r)) out.push('TIDAK_DIBUKUKAN')
  else if (r.state !== 'COCOK') out.push('TANPA_BANK')
  if (isDoubleCharge(r)) out.push('BAYAR_GANDA')
  if (r.refunded) out.push('REFUND')
  if (isTariffIssue(r)) out.push('TARIF')
  return out.length ? out : ['BERSIH']
}

/** How many receipts carry `finding`: the number on its stat card and on its chip. */
export const countFinding = (rows: readonly FindingInput[], finding: Finding) => rows.filter(r => findingsOf(r).includes(finding)).length

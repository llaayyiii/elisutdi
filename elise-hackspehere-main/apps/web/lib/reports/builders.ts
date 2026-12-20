// The exportable reports as plain tables: what each export holds, which filter it honours, and the identity masking of
// the payment audit. Each builder takes what its page already reads (service answers, chain views) and nothing more,
// so an export never shows more than the page. Every word is in the language of `base.t`/`base.f`. Pure; the data is
// fetched in lib/reports/sources.ts.
import { CONFIRMATION, FUND_STATE, LEDGER_STATE, REPORT_STATUS, termLabel } from '@elise/credentials/labels'
import type { ProgramSemester } from '../chain.ts'
import type { RevisionSummary } from '../documents.ts'
import type { Format } from '../i18n/format.ts'
import type { T } from '../i18n/messages/index.ts'
import type { ObjectionState, ObjectionView } from '../objections.ts'
import { FINDINGS, type Finding, findingsOf } from '../payment-findings.ts'
import { FEES } from '../payment-labels.ts'
import type { AuditRow, Batch, FeeType, Fund, LedgerRow, RefundState, RefundView, Settlement } from '../services.ts'
import type { Column, Report, Value } from './report.ts'
import { filterText } from './report.ts'

/** 20251 → "Odd 2025/2026" / "Ganjil 2025/2026"; empty for no semester. */
export const semesterText = (f: Format, semester: number | null | undefined) => (semester ? f.semester(semester) : '')

type Base = { generatedAt: Date; programName: (program: string) => string; t: T; f: Format }

/** Option labels of a report filter, keyed by value. */
export const feeLabels = (t: T) => Object.fromEntries(FEES.map(x => [x, t(`documents.fee.${x}`)])) as Record<FeeType, string>
export const findingLabels = (t: T) => Object.fromEntries(FINDINGS.map(x => [x, t(`documents.finding.${x}`)])) as Record<Finding, string>
const feeText = (t: T, fee: FeeType) => (FEES.includes(fee) ? t(`documents.fee.${fee}`) : fee)
const ledgerText = (f: Format, state: LedgerRow['state']) => termLabel(LEDGER_STATE[state], f.locale)
const yesNo = (t: T, b: boolean) => (b ? t('documents.report.yes') : t('documents.report.no'))
/** Who paid, in words. */
export const payerText = (t: T, payer: 'MAHASISWA' | 'KIP' | null | undefined) =>
  payer === 'KIP' ? t('documents.payer.fund') : payer === 'MAHASISWA' ? t('documents.payer.student') : '-'
const refundText = (t: T, state: RefundState | 'REQUESTED' | null | undefined) => (!state ? '' : t(`documents.refund.${state}`))

// ---- (a) payment audit (government) ----

export type AuditFilters = { fee?: FeeType | null; finding?: Finding | null; program?: string | null }

/** Who the audit names for a receipt: the NIM only where the auditor must follow up; clean receipts stay masked. */
export function auditIdentity(r: Pick<AuditRow, 'clean' | 'nim' | 'nimMasked'>, t: T): string {
  if (r.clean) return r.nimMasked ?? t('documents.report.audit.masked')
  return r.nim ?? r.nimMasked ?? t('documents.report.audit.unknownToBank')
}

export const auditPayer = (
  r: Pick<AuditRow, 'clean' | 'kip' | 'payer' | 'fundId'>,
  fundName: (fundId: string | null) => string | null,
  t: T,
) => (r.kip ? (fundName(r.fundId) ?? t('documents.payer.fund')) : r.clean ? t('documents.report.audit.masked') : payerText(t, r.payer))

const auditFindings = (r: AuditRow) => findingsOf({ state: r.state, doubleCharged: r.doubleCharged, flags: r.flags, refunded: !!r.refund })

export function auditReport(
  rows: AuditRow[],
  f: AuditFilters,
  base: Base & { fundName: (fundId: string | null) => string | null; subtitle?: string },
): Report {
  const { t } = base
  const fmt = base.f
  const picked = rows
    .filter(r => (!f.fee || r.feeType === f.fee) && (!f.program || r.program === f.program))
    .filter(r => !f.finding || auditFindings(r).includes(f.finding))
    .sort((a, b) => (b.paidAt ?? b.bankAt ?? 0) - (a.paidAt ?? a.bankAt ?? 0))
  const count = (finding: Finding) => picked.filter(r => auditFindings(r).includes(finding)).length
  const columns: Column[] = [
    { key: 'at', label: t('documents.report.col.paidAt'), kind: 'date', width: 1.1 },
    { key: 'program', label: t('documents.report.col.program'), width: 1.4 },
    { key: 'student', label: t('documents.report.col.studentNim'), kind: 'mono', width: 1 },
    { key: 'fee', label: t('documents.report.col.fee'), width: 0.7 },
    { key: 'semester', label: t('documents.report.col.semester'), width: 1 },
    { key: 'payer', label: t('documents.report.col.payer'), width: 1.2 },
    { key: 'amount', label: t('documents.report.col.amount'), kind: 'rupiah', width: 1 },
    { key: 'ledger', label: t('documents.report.col.ledger'), width: 1.3 },
    { key: 'findings', label: t('documents.report.col.findings'), width: 1.2 },
    { key: 'refund', label: t('documents.report.col.refund'), width: 1 },
    { key: 'receipt', label: t('documents.report.col.receipt'), kind: 'hash', width: 1.1 },
  ]
  const all = t('documents.report.all')
  const findings = findingLabels(t)
  return {
    slug: t('documents.report.audit.slug'),
    title: t('documents.report.audit.title'),
    subtitle: base.subtitle,
    filters: [
      [t('documents.report.col.program'), f.program ? base.programName(f.program) : all],
      [t('documents.report.col.fee'), filterText(f.fee, all, feeLabels(t))],
      [t('documents.report.col.findings'), filterText(f.finding, all, findings)],
    ],
    source: t('documents.report.audit.source'),
    generatedAt: base.generatedAt,
    summary: [
      [t('documents.report.audit.sum.receipts'), String(picked.length)],
      [ledgerText(fmt, 'TIDAK DICATAT KAMPUS'), String(count('TIDAK_DIBUKUKAN'))],
      [findings.BAYAR_GANDA, String(count('BAYAR_GANDA'))],
      [findings.REFUND, String(count('REFUND'))],
      [findings.BERSIH, String(count('BERSIH'))],
    ],
    columns,
    rows: picked.map(r => ({
      at: r.paidAt ?? (r.bankAt || r.campusAt || null),
      program: base.programName(r.program),
      student: auditIdentity(r, t),
      fee: feeText(t, r.feeType),
      semester: semesterText(fmt, r.semester),
      payer: auditPayer(r, base.fundName, t),
      amount: r.amount,
      ledger: ledgerText(fmt, r.state),
      findings: auditFindings(r)
        .map(x => findings[x])
        .join('; '),
      refund: refundText(t, r.refund?.state),
      receipt: r.receipt,
    })),
    notes: [t('documents.report.audit.note')],
    empty: t('documents.report.audit.empty'),
  }
}

export const AUDIT_FINDINGS = FINDINGS

// ---- (b) program status (government) ----

export type GridEntry = ({ ok: true } & ProgramSemester) | { ok: false; program: string; semester: number; error: string }
export type ObjectionCount = { program: string; open: number; overdue: number; escalated: number; resolved: number }
export type StatusFilters = { program?: string | null; semester?: number | null; status?: string | null }
/** The status filter's values: the report statuses and BELUM (nothing reported). */
export const STATUS_FILTERS = ['SELARAS', 'MENUNGGU', 'SELISIH', 'BELUM'] as const
export const statusFilterLabels = (t: T, f: Format): Record<string, string> => ({
  SELARAS: termLabel(REPORT_STATUS.SELARAS, f.locale),
  MENUNGGU: termLabel(REPORT_STATUS.MENUNGGU, f.locale),
  SELISIH: termLabel(REPORT_STATUS.SELISIH, f.locale),
  BELUM: t('documents.report.status.notReported'),
})

/** The page's facet value of one entry: a report status, BELUM (nothing reported, no open round) or GALAT. */
export const statusOf = (g: GridEntry) => (!g.ok ? 'GALAT' : g.reports === 0 && !g.openRound ? 'BELUM' : g.status)

export function statusReport(
  grid: GridEntry[],
  extra: {
    revisions: { program: string; result: { ok: true; data: RevisionSummary } | { ok: false; error: string } }[]
    objections: ObjectionCount[] | null
  },
  f: StatusFilters,
  base: Base & { subtitle?: string },
): Report {
  const { t } = base
  const fmt = base.f
  const labels = statusFilterLabels(t, fmt)
  const rev = new Map(extra.revisions.map(r => [r.program, r.result]))
  const obj = new Map((extra.objections ?? []).map(o => [o.program, o]))
  const picked = grid
    .filter(g => (!f.program || g.program === f.program) && (!f.semester || g.semester === f.semester))
    .filter(g => !f.status || statusOf(g) === f.status)
    .sort((a, b) => base.programName(a.program).localeCompare(base.programName(b.program), 'id') || a.semester - b.semester)
  const count = (s: string) => picked.filter(g => statusOf(g) === s).length
  const num = (v: number | undefined): Value => (v === undefined ? null : v)
  const all = t('documents.report.all')
  return {
    slug: t('documents.report.status.slug'),
    title: t('documents.report.status.title'),
    subtitle: base.subtitle,
    filters: [
      [t('documents.report.col.program'), f.program ? base.programName(f.program) : all],
      [t('documents.report.col.semester'), f.semester ? semesterText(fmt, f.semester) : all],
      [t('documents.report.col.status'), filterText(f.status, all, labels)],
    ],
    source: t('documents.report.status.source'),
    generatedAt: base.generatedAt,
    summary: [
      [labels.SELARAS as string, String(count('SELARAS'))],
      [labels.MENUNGGU as string, String(count('MENUNGGU'))],
      [labels.SELISIH as string, String(count('SELISIH'))],
      [labels.BELUM as string, String(count('BELUM'))],
      [t('documents.report.status.openChecks'), String(picked.filter(g => g.ok && g.openRound).length)],
    ],
    columns: [
      { key: 'program', label: t('documents.report.col.program'), width: 1.6 },
      { key: 'semester', label: t('documents.report.col.semester'), width: 1 },
      { key: 'status', label: t('documents.report.col.status'), width: 1.1 },
      { key: 'reports', label: t('documents.report.status.col.reports'), kind: 'int', width: 0.7 },
      { key: 'checks', label: t('documents.report.status.col.checks'), kind: 'int', width: 0.8 },
      { key: 'round', label: t('documents.report.status.col.round'), width: 1.2 },
      { key: 'last', label: t('documents.report.status.col.last'), kind: 'date', width: 1.1 },
      { key: 'revisions', label: t('documents.report.status.col.revisions'), kind: 'int', width: 0.9 },
      { key: 'noEvidence', label: t('documents.report.status.col.noEvidence'), kind: 'int', width: 0.9 },
      { key: 'objOpen', label: t('documents.report.status.col.objOpen'), kind: 'int', width: 0.8 },
      { key: 'objOverdue', label: t('documents.report.status.col.objOverdue'), kind: 'int', width: 0.9 },
    ],
    rows: picked.map(g => {
      const r = rev.get(g.program)
      const o = obj.get(g.program)
      const state = statusOf(g)
      return {
        program: base.programName(g.program),
        semester: semesterText(fmt, g.semester),
        status: state === 'GALAT' ? t('documents.report.status.readFailed') : (labels[state] ?? state),
        reports: g.ok ? g.reports : null,
        checks: g.ok ? g.checks : null,
        round: !g.ok ? g.error : g.openRound ? t('documents.report.status.awaitingPddikti') : null,
        last: g.ok ? g.lastAt : null,
        revisions: r?.ok ? r.data.revisions : null,
        noEvidence: r?.ok ? r.data.changedWithoutEvidence : null,
        objOpen: num(o?.open),
        objOverdue: num(o?.overdue),
      }
    }),
    notes: [t('documents.report.status.note'), ...(extra.objections === null ? [t('documents.report.status.noObjections')] : [])],
    empty: t('documents.report.status.empty'),
  }
}

// ---- (c) scholarship disbursement per fund (government) ----

export type FundWithFunder = Fund & { funder: { code: string; name: string } }
export type BatchWithFunder = Batch & { funder: { code: string; name: string } }
export type FundsFilters = { funder?: string | null; semester?: number | null }

const PAID: (keyof typeof FUND_STATE)[] = ['SETTLED', 'ACKNOWLEDGED', 'DISPUTED']

export function fundsReport(
  funds: FundWithFunder[],
  batches: BatchWithFunder[],
  f: FundsFilters,
  base: Base & { subtitle?: string },
): Report {
  const { t } = base
  const fmt = base.f
  const term = (k: keyof typeof FUND_STATE) => termLabel(FUND_STATE[k], fmt.locale)
  const overdue = termLabel(CONFIRMATION.OVERDUE, fmt.locale)
  const keyOf = (funder: string, fundId: string, semester: number) => `${funder}|${fundId.toLowerCase()}|${semester}`
  const groups = new Map<string, { funder: { code: string; name: string }; fundId: string; semester: number; batches: BatchWithFunder[] }>()
  for (const b of batches) {
    if ((f.funder && b.funder.code !== f.funder) || (f.semester && b.semester !== f.semester)) continue
    const k = keyOf(b.funder.code, b.fundId, b.semester)
    const g = groups.get(k) ?? { funder: b.funder, fundId: b.fundId, semester: b.semester, batches: [] }
    g.batches.push(b)
    groups.set(k, g)
  }
  const fundOf = (code: string, fundId: string) =>
    funds.find(x => x.funder.code === code && x.fund_id.toLowerCase() === fundId.toLowerCase())
  const rows = [...groups.values()]
    .map(g => {
      const items = g.batches.flatMap(b => b.items)
      const on = (s: string) => items.filter(i => i.onChain === s).length
      const fund = fundOf(g.funder.code, g.fundId)
      return {
        fund: fund?.name ?? g.fundId,
        code: fund?.code ?? '',
        funder: g.funder.name,
        semester: semesterText(fmt, g.semester),
        batches: g.batches.length,
        checked: items.length,
        eligible: items.filter(i => i.result === 'LULUS').length,
        held: items.filter(i => i.result === 'DITAHAN').length,
        authorized: on('AUTHORIZED'),
        settled: on('SETTLED'),
        acknowledged: on('ACKNOWLEDGED'),
        disputed: on('DISPUTED'),
        cancelled: on('CANCELLED'),
        overdue: items.filter(i => i.acknowledgement === 'OVERDUE').length,
        approvedAmount: items
          .filter(i => i.onChain === 'AUTHORIZED' || PAID.includes(i.onChain as keyof typeof FUND_STATE))
          .reduce((n, i) => n + i.allowance, 0),
        paidAmount: items.filter(i => PAID.includes(i.onChain as keyof typeof FUND_STATE)).reduce((n, i) => n + i.allowance, 0),
        _sort: `${g.funder.name}|${fund?.name ?? g.fundId}|${g.semester}`,
      }
    })
    .sort((a, b) => a._sort.localeCompare(b._sort, 'id'))
    .map(({ _sort, ...r }) => r)
  const sum = (k: keyof (typeof rows)[number]) => rows.reduce((n, r) => n + (r[k] as number), 0)
  const all = t('documents.report.all')
  return {
    slug: t('documents.report.funds.slug'),
    title: t('documents.report.funds.title'),
    subtitle: base.subtitle,
    filters: [
      [t('documents.report.funds.col.funder'), f.funder ? (batches.find(b => b.funder.code === f.funder)?.funder.name ?? f.funder) : all],
      [t('documents.report.col.semester'), f.semester ? semesterText(fmt, f.semester) : all],
    ],
    source: t('documents.report.funds.source'),
    generatedAt: base.generatedAt,
    summary: [
      [t('documents.report.funds.sum.funds'), String(rows.length)],
      [term('AUTHORIZED'), String(sum('authorized'))],
      [t('documents.report.funds.sum.paid'), String(sum('settled') + sum('acknowledged') + sum('disputed'))],
      [term('DISPUTED'), String(sum('disputed'))],
      [overdue, String(sum('overdue'))],
    ],
    columns: [
      { key: 'fund', label: t('documents.report.funds.col.fund'), width: 1.4 },
      { key: 'funder', label: t('documents.report.funds.col.funder'), width: 1.3 },
      { key: 'semester', label: t('documents.report.col.semester'), width: 1 },
      { key: 'batches', label: t('documents.report.funds.col.batches'), kind: 'int', width: 0.5 },
      { key: 'checked', label: t('documents.report.funds.col.checked'), kind: 'int', width: 0.6 },
      { key: 'eligible', label: t('documents.report.funds.col.eligible'), kind: 'int', width: 0.6 },
      { key: 'held', label: t('documents.report.funds.col.held'), kind: 'int', width: 0.6 },
      { key: 'authorized', label: term('AUTHORIZED'), kind: 'int', width: 0.7 },
      { key: 'settled', label: term('SETTLED'), kind: 'int', width: 0.9 },
      { key: 'acknowledged', label: term('ACKNOWLEDGED'), kind: 'int', width: 0.7 },
      { key: 'disputed', label: term('DISPUTED'), kind: 'int', width: 0.7 },
      { key: 'cancelled', label: term('CANCELLED'), kind: 'int', width: 0.7 },
      { key: 'overdue', label: overdue, kind: 'int', width: 0.7 },
      { key: 'approvedAmount', label: t('documents.report.funds.col.approvedAmount'), kind: 'rupiah', width: 1.1 },
      { key: 'paidAmount', label: t('documents.report.funds.col.paidAmount'), kind: 'rupiah', width: 1.1 },
    ],
    rows,
    notes: [t('documents.report.funds.note')],
    empty: t('documents.report.funds.empty'),
  }
}

// ---- (d) campus: payment book and objections ----

export type BookFilters = { fee?: FeeType | null; state?: LedgerRow['state'] | null }

export function campusPaymentsReport(
  ledger: LedgerRow[],
  extra: { settlements: Settlement[]; refunds: RefundView[]; names: Map<string, string> },
  f: BookFilters,
  base: Base & { program: string },
): Report {
  const { t } = base
  const fmt = base.f
  const labels = findingLabels(t)
  const bank = new Map(extra.settlements.filter(s => s.receipt).map(s => [s.receipt as string, s]))
  const refundOf = new Map(extra.refunds.map(r => [r.receipt, r]))
  const findings = (r: LedgerRow) =>
    findingsOf({
      state: r.state,
      doubleCharged: r.doubleCharged,
      flags: bank.get(r.receipt)?.flags ?? [],
      refunded: !!(r.refund || refundOf.get(r.receipt)),
    })
  const picked = ledger.filter(r => (!f.fee || r.feeType === f.fee) && (!f.state || r.state === f.state))
  const rows = picked
    .map(r => {
      const s = bank.get(r.receipt)
      const nim = r.record?.nim ?? s?.nim ?? null
      const refund = refundOf.get(r.receipt)
      return {
        at: r.record?.paidAt ?? s?.at ?? (r.bankAt || null),
        nim,
        name: nim ? (extra.names.get(nim) ?? '') : '',
        fee: feeText(t, r.feeType),
        semester: semesterText(fmt, r.record?.semester ?? s?.semester),
        payer: payerText(t, r.record?.payer ?? s?.payer),
        golongan: r.record?.golongan ?? s?.golongan ?? null,
        amount: r.record?.amount ?? s?.amount ?? null,
        ledger: ledgerText(fmt, r.state),
        findings: findings(r)
          .map(x => labels[x])
          .join('; '),
        flags: (s?.flags ?? []).map(x => t(`documents.flag.${x.kind}`)).join('; '),
        refund: refundText(t, r.refund?.state ?? (refund ? (refund.onChain === 'NONE' ? 'REQUESTED' : refund.onChain) : null)),
        receipt: r.receipt,
      }
    })
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
  const all = t('documents.report.all')
  return {
    slug: t('documents.report.book.slug'),
    title: t('documents.report.book.title'),
    subtitle: base.programName(base.program),
    filters: [
      [t('documents.report.col.fee'), filterText(f.fee, all, feeLabels(t))],
      [
        t('documents.report.col.status'),
        filterText(f.state, all, Object.fromEntries(Object.keys(LEDGER_STATE).map(k => [k, ledgerText(fmt, k as LedgerRow['state'])]))),
      ],
    ],
    source: t('documents.report.book.source'),
    generatedAt: base.generatedAt,
    summary: [
      [t('documents.report.audit.sum.receipts'), String(rows.length)],
      [ledgerText(fmt, 'COCOK'), String(picked.filter(r => r.state === 'COCOK').length)],
      [ledgerText(fmt, 'TIDAK DICATAT KAMPUS'), String(picked.filter(r => r.state === 'TIDAK DICATAT KAMPUS').length)],
      [labels.BAYAR_GANDA, String(picked.filter(r => findings(r).includes('BAYAR_GANDA')).length)],
    ],
    columns: [
      { key: 'at', label: t('documents.report.col.paidAt'), kind: 'date', width: 1.1 },
      { key: 'nim', label: t('documents.report.col.nim'), kind: 'mono', width: 0.9 },
      { key: 'name', label: t('documents.report.col.name'), width: 1.3 },
      { key: 'fee', label: t('documents.report.col.fee'), width: 0.7 },
      { key: 'semester', label: t('documents.report.col.semester'), width: 1 },
      { key: 'payer', label: t('documents.report.col.payer'), width: 1 },
      { key: 'golongan', label: t('documents.report.col.band'), kind: 'int', width: 0.6 },
      { key: 'amount', label: t('documents.report.col.amount'), kind: 'rupiah', width: 1 },
      { key: 'ledger', label: t('documents.report.col.ledger'), width: 1.3 },
      { key: 'findings', label: t('documents.report.col.findings'), width: 1.1 },
      { key: 'refund', label: t('documents.report.col.refund'), width: 1 },
      { key: 'receipt', label: t('documents.report.col.receipt'), kind: 'hash', width: 1.1 },
    ],
    rows,
    empty: t('documents.report.audit.empty'),
  }
}

/** ObjectionRegistry states in words (the same as the badges on the objection pages). */
export const OBJECTION_STATES = ['FILED', 'RESPONDED', 'ESCALATED', 'RESOLVED'] as const
export const objectionText = (t: T, state: ObjectionState) => (state === 'NONE' ? '-' : t(`documents.objection.${state}`))
export type ObjectionFilters = { state?: ObjectionState | 'TERLAMBAT' | null }

export function objectionsReport(
  list: ObjectionView[],
  names: Map<string, string>,
  f: ObjectionFilters,
  base: Base & { program: string },
): Report {
  const { t } = base
  const fmt = base.f
  const overdue = t('documents.objection.overdue')
  const picked = list
    .filter(o => !f.state || (f.state === 'TERLAMBAT' ? o.overdue : o.state === f.state))
    .sort((a, b) => b.filedAt - a.filedAt)
  return {
    slug: t('documents.report.objections.slug'),
    title: t('documents.report.objections.title'),
    subtitle: base.programName(base.program),
    filters: [
      [
        t('documents.report.col.status'),
        filterText(f.state, t('documents.report.all'), {
          ...Object.fromEntries(OBJECTION_STATES.map(s => [s, objectionText(t, s)])),
          TERLAMBAT: overdue,
        }),
      ],
    ],
    source: t('documents.report.objections.source'),
    generatedAt: base.generatedAt,
    summary: [
      [t('documents.report.objections.sum.total'), String(picked.length)],
      [t('documents.report.objections.sum.open'), String(picked.filter(o => o.state !== 'RESOLVED').length)],
      [overdue, String(picked.filter(o => o.overdue).length)],
      [t('documents.report.objections.sum.accepted'), String(picked.filter(o => o.outcome === 'DITERIMA').length)],
    ],
    columns: [
      { key: 'id', label: t('documents.report.objections.col.id'), kind: 'int', width: 0.4 },
      { key: 'filed', label: t('documents.report.objections.col.filed'), kind: 'date', width: 1.1 },
      { key: 'nim', label: t('documents.report.col.nim'), kind: 'mono', width: 0.9 },
      { key: 'name', label: t('documents.report.col.name'), width: 1.3 },
      { key: 'semester', label: t('documents.report.col.semester'), width: 1 },
      { key: 'course', label: t('documents.report.objections.col.course'), width: 1.6 },
      { key: 'state', label: t('documents.report.col.status'), width: 1 },
      { key: 'overdue', label: overdue, width: 0.6 },
      { key: 'outcome', label: t('documents.report.objections.col.outcome'), width: 0.7 },
      { key: 'updated', label: t('documents.report.status.col.last'), kind: 'date', width: 1.1 },
    ],
    rows: picked.map(o => ({
      id: o.id,
      filed: o.filedAt,
      nim: o.nim,
      name: o.nim ? (names.get(o.nim) ?? '') : '',
      semester: semesterText(fmt, o.semester),
      course: [o.courseCode, o.courseName].filter(Boolean).join(' '),
      state: objectionText(t, o.state),
      overdue: yesNo(t, o.overdue),
      outcome:
        o.outcome === 'DITERIMA'
          ? t('documents.report.objections.accepted')
          : o.outcome === 'DITOLAK'
            ? t('documents.report.objections.rejected')
            : '',
      updated: o.updatedAt,
    })),
    notes: [t('documents.report.objections.note')],
    empty: t('documents.report.objections.empty'),
  }
}

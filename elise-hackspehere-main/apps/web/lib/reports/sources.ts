// What each export reads, with the same calls and the same permission as its page: the signed-in user's own service
// tokens, so every service decides again what this user may see. Reports are written in the viewer's language. Server only.
import { LEDGER_STATE, REPORT_STATUS } from '@elise/credentials/labels'

import { chainConfigured, objectionCounts, registeredPrograms, statusGrid } from '../chain.ts'
import { config, programName } from '../config.ts'
import { revisionSummaries } from '../documents.ts'
import { getI18n } from '../i18n/server.ts'
import type { ObjectionState } from '../objections.ts'
import { objectionApi } from '../objections.ts'
import { FINDINGS, type Finding } from '../payment-findings.ts'
import { AGENCY_LABEL, can, type PortalUser } from '../permissions.ts'
import { campusApi, FEE_TYPES, type FeeType, fundApi, fundServices, gatewayApi, type LedgerRow } from '../services.ts'
import {
  auditReport,
  type BatchWithFunder,
  campusPaymentsReport,
  type FundWithFunder,
  fundsReport,
  OBJECTION_STATES,
  objectionsReport,
  STATUS_FILTERS,
  statusReport,
} from './builders.ts'
import type { ExportOption, Report, ReportI18n } from './report.ts'

export type ReportResult = { ok: true; report: Report } | { ok: false; status: number; error: string }
type Params = URLSearchParams

const pick = <T extends string>(v: string | null, allowed: readonly T[]): T | null =>
  v && (allowed as readonly string[]).includes(v) ? (v as T) : null
const semesterParam = (v: string | null) => (v && /^\d{5}$/.test(v) && config().semesters.includes(Number(v)) ? Number(v) : null)
const programParam = (v: string | null) => (v && config().campuses.some(c => c.program === v) ? v : null)
const denied = (t: ReportI18n['t']) => ({ ok: false as const, status: 404, error: t('documents.export.reportNotFound') })
const govSubtitle = (user: PortalUser, t: ReportI18n['t']) =>
  [t('shell.org.government'), user.agency ? AGENCY_LABEL[user.agency] : null, user.name].filter(Boolean).join(' · ')

/**
 * Choices each report offers in its export form (the same values its query string accepts). Names (programs, funders)
 * come as labels; the other options carry a message key, a glossary term or a semester, and ExportMenu writes them in
 * the viewer's language.
 */
export function exportOptions(): Record<
  'programs' | 'semesters' | 'fees' | 'findings' | 'statuses' | 'funders' | 'ledgerStates' | 'objectionStates',
  ExportOption[]
> {
  const c = config()
  return {
    programs: c.campuses.map(x => ({ value: x.program, label: programName(x.program) })),
    semesters: c.semesters.map(s => ({ value: String(s), semester: s })),
    fees: FEE_TYPES.map(f => ({ value: f, key: `documents.fee.${f}` as const })),
    findings: FINDINGS.map(f => ({ value: f, key: `documents.finding.${f}` as const })),
    statuses: STATUS_FILTERS.map(s =>
      s === 'BELUM' ? { value: s, key: 'documents.report.status.notReported' as const } : { value: s, term: REPORT_STATUS[s] },
    ),
    funders: fundServices().map(f => ({ value: f.code, label: f.name })),
    ledgerStates: (['COCOK', 'TIDAK DICATAT KAMPUS', 'TANPA KONFIRMASI BANK'] as const).map(s => ({ value: s, term: LEDGER_STATE[s] })),
    objectionStates: [
      ...OBJECTION_STATES.map(s => ({ value: s, key: `documents.objection.${s}` as const })),
      { value: 'TERLAMBAT', key: 'documents.objection.overdue' as const },
    ],
  }
}

/** Government exports: audit-pembayaran, status-prodi, beasiswa. */
export async function governmentReport(user: PortalUser, name: string, q: Params): Promise<ReportResult> {
  const generatedAt = new Date()
  const { t, f } = await getI18n()
  const base = { generatedAt, programName, subtitle: govSubtitle(user, t), t, f }
  if (name === 'audit-pembayaran') {
    if (!can(user, 'audit.read')) return denied(t)
    const [audit, funds] = await Promise.all([
      gatewayApi(user).audit(),
      Promise.all(fundServices().map(async f => ({ funder: f, res: await fundApi(user, f).funds() }))),
    ])
    if (!audit.ok) return { ok: false, status: 502, error: audit.error }
    const fundName = new Map(
      funds.flatMap(({ funder, res }) =>
        res.ok ? res.data.map(x => [x.fund_id.toLowerCase(), `${x.name} · ${funder.name}`] as const) : [],
      ),
    )
    return {
      ok: true,
      report: auditReport(
        audit.data,
        {
          fee: pick<FeeType>(q.get('jenis'), FEE_TYPES),
          finding: pick<Finding>(q.get('temuan'), FINDINGS),
          program: programParam(q.get('prodi')),
        },
        { ...base, fundName: id => fundName.get(id?.toLowerCase() ?? '') ?? null },
      ),
    }
  }
  if (name === 'status-prodi') {
    if (!can(user, 'status.read')) return denied(t)
    if (!chainConfigured()) return { ok: false, status: 503, error: t('documents.export.chainMissing') }
    const c = config()
    const programs = [...new Set([...registeredPrograms(), ...c.campuses.map(x => x.program)])].sort()
    const [grid, revisions, objections] = await Promise.all([
      statusGrid(programs, c.semesters),
      revisionSummaries(user),
      objectionCounts(programs).catch(() => null),
    ])
    const status = q.get('status')
    return {
      ok: true,
      report: statusReport(
        grid,
        {
          revisions: revisions.map(r => ({
            program: r.program,
            result: r.result.ok ? { ok: true as const, data: r.result.data } : { ok: false as const, error: r.result.error },
          })),
          objections,
        },
        {
          program: q.get('prodi') && programs.includes(q.get('prodi') as string) ? q.get('prodi') : null,
          semester: semesterParam(q.get('semester')),
          status: status && (STATUS_FILTERS as readonly string[]).includes(status) ? status : null,
        },
        base,
      ),
    }
  }
  if (name === 'beasiswa') {
    if (!can(user, 'funds.read')) return denied(t)
    const funder = pick(
      q.get('pemberi'),
      fundServices().map(f => f.code),
    )
    const services = fundServices().filter(f => !funder || f.code === funder)
    const per = await Promise.all(
      services.map(async f => {
        const api = fundApi(user, f)
        const [funds, batches] = await Promise.all([api.funds(), api.batches()])
        const details = batches.ok ? await Promise.all(batches.data.map(b => api.batch(b.id))) : []
        return { funder: f, funds, batches, details }
      }),
    )
    const failed = per.find(p => !p.funds.ok || !p.batches.ok || p.details.some(d => !d.ok))
    if (failed) {
      const err = [failed.funds, failed.batches, ...failed.details].find(r => !r.ok)
      return {
        ok: false,
        status: 502,
        error: err && !err.ok ? `${failed.funder.name}: ${err.error}` : t('documents.export.readFailed', { source: failed.funder.name }),
      }
    }
    const funds: FundWithFunder[] = per.flatMap(p => (p.funds.ok ? p.funds.data.map(x => ({ ...x, funder: p.funder })) : []))
    const batches: BatchWithFunder[] = per.flatMap(p => p.details.flatMap(d => (d.ok ? [{ ...d.data, funder: p.funder }] : [])))
    return { ok: true, report: fundsReport(funds, batches, { funder, semester: semesterParam(q.get('semester')) }, base) }
  }
  return denied(t)
}

/** Campus exports: buku-pembayaran, keberatan (the user's own program only). */
export async function campusReport(user: PortalUser, name: string, q: Params): Promise<ReportResult> {
  const program = user.program
  const { t, f } = await getI18n()
  if (!program) return denied(t)
  const generatedAt = new Date()
  const base = { generatedAt, programName, program, t, f }
  if (name === 'buku-pembayaran') {
    if (!can(user, 'payments.read')) return denied(t)
    const api = campusApi(user)
    const gateway = gatewayApi(user)
    const [ledger, settlements, refunds, students] = await Promise.all([
      api.payments(),
      gateway.settlements(),
      gateway.refunds(),
      api.siakadStudents(),
    ])
    if (!ledger.ok) return { ok: false, status: 502, error: ledger.error }
    return {
      ok: true,
      report: campusPaymentsReport(
        ledger.data,
        {
          settlements: settlements.ok ? settlements.data : [],
          refunds: refunds.ok ? refunds.data : [],
          names: new Map((students.ok ? students.data : []).map(s => [s.nim, s.name])),
        },
        {
          fee: pick<FeeType>(q.get('jenis'), FEE_TYPES),
          state: pick<LedgerRow['state']>(q.get('status'), [
            'COCOK',
            'TIDAK DICATAT KAMPUS',
            'TANPA KONFIRMASI BANK',
            'DIHAPUS DARI BUKU KAMPUS',
          ]),
        },
        base,
      ),
    }
  }
  if (name === 'keberatan') {
    if (!can(user, 'objection.read')) return denied(t)
    const [list, students] = await Promise.all([objectionApi(user).list(), campusApi(user).siakadStudents()])
    if (!list.ok) return { ok: false, status: 502, error: list.error }
    return {
      ok: true,
      report: objectionsReport(
        list.data,
        new Map((students.ok ? students.data : []).map(s => [s.nim, s.name])),
        { state: pick<ObjectionState | 'TERLAMBAT'>(q.get('status'), ['FILED', 'RESPONDED', 'ESCALATED', 'RESOLVED', 'TERLAMBAT']) },
        base,
      ),
    }
  }
  return denied(t)
}

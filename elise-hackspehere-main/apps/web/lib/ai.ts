// The portal's side of services/ai-assistant. The portal gathers what the signed-in user may already see, with that
// user's own tokens to the institutions' services, and hands only that to the AI service; the AI service holds no key
// and decides nothing. Server only.
import { CARD_STATE, FUND_STATE, LEDGER_STATE, REFUND_STATE, reportStatusLabel, type Term, termLabel } from '@elise/credentials/labels'
import { AI_ASSISTANT_AUDIENCE, signServiceToken } from '@elise/service-auth'
import { chainConfigured, objectionCounts, registeredPrograms, statusGrid } from './chain.ts'
import { config, programName } from './config.ts'
import { revisionSummaries } from './documents.ts'
import type { Locale } from './i18n/core.ts'
import type { Format } from './i18n/format.ts'
import type { PlainKey, T } from './i18n/messages/index.ts'
import { objectionApi } from './objections.ts'
import type { PortalUser } from './permissions.ts'
import { bankApi, call, campusApi, fundApi, fundServices, gatewayApi, type Result, subjectOf } from './services.ts'
import { studentOverview } from './student-view.ts'

// ---- shapes of the AI service (kept here so the portal does not bundle the service) ----

export type CheckResult = 'cocok' | 'tidak_cocok' | 'tidak_terbaca' | 'tidak_tersedia'
export type Finding = { field: string; document: string; submitted: string }
export type DocumentCheck = {
  id: number | null
  sha256: string
  kind: number
  semester: number
  result: CheckResult
  label: string
  fields: string[]
  findings: Finding[]
  extracted: {
    mahasiswa: { nama: string; nim: string | null; ipk: number | null }[]
    nilai: { nim: string | null; kodeMataKuliah: string | null; nilaiLama: string | null; nilaiBaru: string | null }[]
    tanggal: string[]
    penandaTangan: { nama: string | null; jabatan: string | null }
  } | null
  sent: 'teks' | 'berkas' | 'tidak'
  note: string
  provider: string
  proceededAt: string | null
}
export type StoredCheck = Omit<DocumentCheck, 'id' | 'label' | 'findings' | 'extracted' | 'sent' | 'note'> & {
  id: number
  createdAt: string
}
export type CheckCounts = { program: string; checked: number; cocok: number; tidakCocok: number; tidakTerbaca: number; proceeded: number }
export type AiStatus = { provider: string; model: string; configured: boolean; offReason: string | null }

export type AssistantAnswer = {
  kind: 'jawaban' | 'draf' | 'di_luar_cakupan' | 'ditolak' | 'tidak_tersedia'
  answer: string
  sources: { id: string; label: string; url: string | null }[]
  draft: {
    target: 'keberatan_nilai' | 'lldikti' | 'ombudsman' | 'puslapdik'
    title: string
    body: string
    course: string | null
    semester: number | null
  } | null
  origin: 'ai' | 'aturan' | 'templat'
  note: string | null
}

export type TanyaTable = {
  columns: { key: string; label: string; numeric?: boolean }[]
  rows: Record<string, string | number>[]
  totals: Record<string, number>
}
export type TanyaAnswer = {
  plan: { query: string; filters: { program: string | null; semester: number | null; feeType: string | null } } | null
  planText: string | null
  planOrigin: 'ai' | 'manual' | null
  table: TanyaTable | null
  summary: string
  summaryOrigin: 'ai' | 'templat'
  note: string | null
}

/** The catalogue the officer can also pick from by hand (same ids as services/ai-assistant QUERIES); `label` is a catalog key. */
export const TANYA_QUERIES: { id: string; label: PlainKey; filters: ('program' | 'semester' | 'feeType')[] }[] = [
  { id: 'data_berbeda', label: 'pemerintah.ask.query.dataDiffers', filters: ['program', 'semester'] },
  { id: 'menunggu_pemeriksaan', label: 'pemerintah.ask.query.awaitingCheck', filters: ['program', 'semester'] },
  { id: 'tidak_dibukukan', label: 'pemerintah.ask.query.notBooked', filters: ['program', 'semester', 'feeType'] },
  { id: 'bayar_ganda', label: 'pemerintah.ask.query.doubleCharge', filters: ['program', 'semester', 'feeType'] },
  { id: 'diterima_kurang', label: 'pemerintah.ask.query.receivedShort', filters: ['program', 'semester'] },
  { id: 'revisi_tanpa_bukti', label: 'pemerintah.ask.query.revisionsNoEvidence', filters: ['program', 'semester'] },
  { id: 'dokumen_tidak_cocok', label: 'pemerintah.ask.query.documentsMismatch', filters: ['program'] },
  { id: 'keberatan_terbuka', label: 'pemerintah.ask.query.openObjections', filters: ['program'] },
]

const noAi = { ok: false as const, status: 503, error: 'Layanan AI belum dikonfigurasi (AI_ASSISTANT_URL)' }
const TIMEOUT_MS = 120_000

function target() {
  const a = config().ai
  return a ? { url: a.url, secret: a.secret, aud: AI_ASSISTANT_AUDIENCE } : null
}

export const aiConfigured = () => config().ai !== null

/** Which provider the AI service runs (or why it is off); null when the service is not configured or unreachable. */
export async function aiStatus(user: PortalUser): Promise<AiStatus | null> {
  const t = target()
  if (!t) return null
  const r = await call<AiStatus>(t, user, 'GET', '/status')
  return r.ok ? r.data : null
}

export function aiApi(user: PortalUser) {
  const t = target()
  const get = <T>(path: string) => (t ? call<T>(t, user, 'GET', path) : Promise.resolve(noAi))
  const post = <T>(path: string, body: unknown) => (t ? call<T>(t, user, 'POST', path, body) : Promise.resolve(noAi))
  return {
    configured: t !== null,
    /** Multipart: the file goes to the AI service only for this check; it is stored at the campus, not there. */
    async checkDocument(file: File, kind: 1 | 2, expected: unknown): Promise<Result<DocumentCheck>> {
      if (!t) return noAi
      const form = new FormData()
      form.set('file', file, file.name)
      form.set('kind', String(kind))
      form.set('expected', JSON.stringify(expected))
      const token = signServiceToken(t.secret, { ...subjectOf(user), aud: t.aud }, { ttlSec: 60 })
      try {
        const res = await fetch(`${t.url}/documents/check`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          body: form,
          cache: 'no-store',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        const body = (await res.json().catch(() => null)) as (DocumentCheck & { error?: string }) | null
        return res.ok
          ? { ok: true, data: body as DocumentCheck }
          : { ok: false, status: res.status, error: body?.error ?? `Layanan AI menjawab ${res.status}` }
      } catch {
        return { ok: false, status: 503, error: 'Layanan AI tidak bisa dihubungi' }
      }
    },
    proceed: (id: number, sha256: string) => post<StoredCheck>(`/documents/checks/${id}/proceed`, { sha256 }),
    checks: () => get<StoredCheck[]>('/documents/checks'),
    summary: () => get<CheckCounts[]>('/documents/checks/summary'),
    /** `locale`: the reader's language; the assistant answers, refuses and drafts in it. */
    ask: (question: string, facts: unknown, locale: Locale) => post<AssistantAnswer>('/assistant', { question, facts, locale }),
    /** `locale` sets the language of the plan text, table headers and summary. */
    tanya: (input: { question?: string; plan?: unknown }, dataset: unknown, locale: Locale) =>
      post<TanyaAnswer>('/tanya', { ...input, dataset, locale }),
  }
}

export const sha256Of = async (file: File) =>
  `0x${Buffer.from(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).toString('hex')}`

// ---- what the student assistant is given: the student's own records, fetched with the student's own token ----

const OBJECTION_STATES = ['NONE', 'FILED', 'RESPONDED', 'ESCALATED', 'RESOLVED'] as const
const isObjectionState = (s: string): s is (typeof OBJECTION_STATES)[number] => (OBJECTION_STATES as readonly string[]).includes(s)

/**
 * The signed-in student's own records, in display words of the reader's locale (`t`, `f`, `locale` from getI18n()), so
 * the assistant answers in that language. `origin` makes portal paths absolute for drafts.
 */
export async function studentFacts(user: PortalUser, origin: string, { t, f: fmt, locale }: { t: T; f: Format; locale: Locale }) {
  const label = (table: Record<string, Term>, k: string | null | undefined) => (k ? (table[k] ? termLabel(table[k], locale) : k) : '-')
  const nim = user.nim as string
  const [overview, payments, cards, objections, statement, funds] = await Promise.all([
    studentOverview(user),
    campusApi(user).payments(nim),
    campusApi(user).cards(),
    objectionApi(user).list(),
    bankApi(user).statement(),
    Promise.all(fundServices().map(async f => ({ f, res: await fundApi(user, f).disbursements() }))),
  ])
  if (!overview.ok) return { ok: false as const, error: overview.error }
  const rec = overview.record
  const c = config().campuses.find(x => x.program === rec.program)
  const credits = statement.ok ? statement.data : []
  return {
    ok: true as const,
    facts: {
      student: {
        nim,
        name: rec.name,
        program: rec.program,
        prodi: c?.prodi ?? rec.program,
        campus: c?.campus ?? rec.program,
        wallet: user.wallet,
      },
      grades: overview.semesters.flatMap(s =>
        s.courses.map(g => ({
          semester: s.semester,
          semesterLabel: fmt.semester(s.semester),
          status: s.status
            ? reportStatusLabel(s.status, locale)
            : s.reported
              ? reportStatusLabel('MENUNGGU', locale)
              : t('mahasiswa.assistant.fact.notReported'),
          courseCode: g.courseCode,
          courseName: g.courseName,
          credits: g.credits,
          letter: g.letter,
          score: fmt.score(g.score),
          proof: g.link,
        })),
      ),
      payments: (payments.ok ? payments.data : []).map(p => ({
        semesterLabel: p.record ? fmt.semester(p.record.semester) : '-',
        feeType: p.feeType,
        amount: p.record?.amount ?? null,
        state: label(LEDGER_STATE, p.state),
        doubleCharged: p.doubleCharged,
        refund: p.refund ? label(REFUND_STATE, p.refund.state) : null,
        kwitansi: `${origin}/mahasiswa/pembayaran/kwitansi/${p.receipt}`,
      })),
      funds: funds.flatMap(({ f, res }) =>
        (res.ok ? res.data : []).map(d => {
          const credit = d.transferSettlementId === null ? undefined : credits.find(x => x.settlementId === d.transferSettlementId)
          return {
            name: d.fundName ?? d.fundCode ?? t('mahasiswa.funds.fallbackName'),
            funder: f.name,
            semesterLabel: fmt.semester(d.semester),
            promised: d.amount,
            credited: credit?.credited ?? null,
            state: label(FUND_STATE, d.state),
            settledAt: d.settledAt ? fmt.dateTime(d.settledAt) : null,
            acknowledgedAt: d.acknowledgedAt ? fmt.dateTime(d.acknowledgedAt) : null,
            proof:
              d.state === 'ACKNOWLEDGED' || d.state === 'DISPUTED'
                ? `${origin}/mahasiswa/beasiswa/bukti?pemberi=${encodeURIComponent(f.code)}&dana=${d.fundId}&semester=${d.semester}`
                : null,
          }
        }),
      ),
      cards: (cards.ok ? cards.data : []).map(k => ({
        cardId: k.cardId,
        state: label(CARD_STATE, k.state),
        validUntil: fmt.date(k.validUntil),
      })),
      objections: (objections.ok ? objections.data : []).map(o => ({
        id: o.id,
        semesterLabel: fmt.semester(o.semester),
        courseCode: o.courseCode,
        courseName: o.courseName,
        state: isObjectionState(o.state) ? t(`mahasiswa.assistant.fact.objection.${o.state}`) : o.state,
        overdue: o.overdue,
        outcome:
          o.outcome === 'DITERIMA'
            ? t('mahasiswa.assistant.fact.accepted')
            : o.outcome === 'DITOLAK'
              ? t('mahasiswa.assistant.fact.rejected')
              : null,
      })),
      objectionPage: `${origin}/mahasiswa/nilai`,
    },
  }
}

// ---- what "Tanya data" runs on: per-program facts the officer can already see, no NIM and no name ----

export async function tanyaDataset(user: PortalUser, { t, f }: { t: T; f: Format }) {
  const c = config()
  const gaps: string[] = []
  let programs: string[] = []
  try {
    programs = [...new Set([...registeredPrograms(), ...c.campuses.map(x => x.program)])].sort()
  } catch (e) {
    gaps.push(t('pemerintah.ask.gap.programs', { error: (e as Error).message }))
    programs = c.campuses.map(x => x.program)
  }
  const [grid, audit, revisions, objections, batches] = await Promise.all([
    chainConfigured() ? statusGrid(programs, c.semesters) : Promise.resolve([]),
    gatewayApi(user).configured ? gatewayApi(user).audit() : Promise.resolve(null),
    revisionSummaries(user),
    chainConfigured()
      ? objectionCounts(programs).catch((e: Error) => {
          gaps.push(t('pemerintah.ask.gap.objections', { error: e.message }))
          return []
        })
      : Promise.resolve([]),
    Promise.all(
      fundServices().map(async f => {
        const list = await fundApi(user, f).batches()
        if (!list.ok) {
          gaps.push(`${f.name}: ${list.error}`)
          return []
        }
        const full = await Promise.all(list.data.map(b => fundApi(user, f).batch(b.id)))
        return full.flatMap((b, i) =>
          b.ok
            ? b.data.items.map(it => ({
                fund: list.data[i]?.fundName ?? f.name,
                program: it.program,
                semester: b.data.semester,
                state: it.onChain ?? 'NONE',
                allowance: it.allowance,
              }))
            : [],
        )
      }),
    ),
  ])
  if (audit && !audit.ok) gaps.push(t('pemerintah.ask.gap.audit', { error: audit.error }))
  for (const r of revisions) if (!r.result.ok) gaps.push(t('pemerintah.ask.gap.revisions', { program: r.program, error: r.result.error }))
  type BySemester = { semester: number; changed: number; evidence: string | null }
  return {
    gaps,
    dataset: {
      programs: programs.map(code => ({ code, name: programName(code) })),
      semesters: c.semesters.map(id => ({ id, label: f.semester(id) })),
      reports: grid.flatMap(g =>
        g.ok
          ? [
              {
                program: g.program,
                semester: g.semester,
                status: g.reports === 0 && !g.openRound ? 'BELUM' : g.status,
                openRound: g.openRound,
                lastAt: g.lastAt,
              },
            ]
          : [],
      ),
      payments: (audit?.ok ? audit.data : []).map(a => ({
        program: a.program,
        semester: a.semester,
        feeType: a.feeType,
        state: a.state,
        doubleCharged: a.doubleCharged,
        amount: a.amount,
      })),
      disbursements: batches.flat(),
      revisions: revisions.flatMap(r =>
        r.result.ok
          ? ((r.result.data as unknown as { bySemester?: BySemester[] }).bySemester ?? []).map(b => ({
              program: r.program,
              semester: b.semester,
              changed: b.changed,
              evidence: !!b.evidence,
            }))
          : [],
      ),
      objections,
    },
  }
}

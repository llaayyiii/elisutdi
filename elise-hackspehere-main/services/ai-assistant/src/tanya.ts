// Feature C, Tanya data: a government officer asks in plain English or Indonesian. The model only picks one query from a fixed
// catalogue and its filters (a plan); code checks the plan, runs the query over data the portal fetched with the
// officer's own token, and builds the table. The model then writes a 2–3 sentence summary whose every number must be
// in that table. No SQL, no free-form query: anything the catalogue doesn't cover is answered with the catalogue.
// Labels, plan text, templates and the summary follow the officer's locale ('en' by default, or 'id').
import {
  allowedNumbers,
  FAILURE_TEXT,
  foreignLinks,
  type GuardContext,
  guardedCall,
  looksEnglish,
  nullable,
  object,
  type Schema,
  sentenceCount,
  UNTRUSTED_RULE,
  unknownNumbers,
  untrusted,
} from '@elise/ai-guard'

export const FEE_TYPES = ['UKT', 'SPI_IPI', 'WISUDA', 'KKN', 'DENDA', 'LAINNYA'] as const
export type FeeType = (typeof FEE_TYPES)[number]

export const LOCALES = ['en', 'id'] as const
export type Locale = (typeof LOCALES)[number]
/** The locale a request asked for; anything else (or nothing) is English, the portal's default. */
export const localeOf = (v: unknown): Locale => (v === 'id' ? 'id' : 'en')
type Text = Record<Locale, string>

/** What the portal fetched for the officer: per-program facts only, no NIM, no name, no file. */
export type Dataset = {
  programs: { code: string; name: string }[]
  semesters: { id: number; label: string }[]
  reports: {
    program: string
    semester: number
    status: 'SELARAS' | 'MENUNGGU' | 'SELISIH' | 'BELUM'
    openRound: boolean
    lastAt: number | null
  }[]
  payments: {
    program: string
    semester: number | null
    feeType: FeeType
    state: 'COCOK' | 'TIDAK DICATAT KAMPUS' | 'TANPA KONFIRMASI BANK'
    doubleCharged: boolean
    amount: number | null
  }[]
  disbursements: { fund: string; program: string | null; semester: number; state: string; allowance: number }[]
  revisions: { program: string; semester: number; changed: number; evidence: boolean }[]
  objections: { program: string; total: number; open: number; overdue: number; escalated: number; resolved: number }[]
}
/** Document checks per program, from this service's own store. */
export type CheckCounts = { program: string; checked: number; cocok: number; tidakCocok: number; tidakTerbaca: number; proceeded: number }

export type Filters = { program: string | null; semester: number | null; feeType: FeeType | null }
export type Plan = { query: QueryId; filters: Filters }
export type Table = {
  columns: { key: string; label: string; numeric?: boolean }[]
  rows: Record<string, string | number>[]
  totals: Record<string, number>
}

const LATE_DAYS = 7
const DAY = 86_400

type Query = {
  label: Text
  /** for the planning prompt (Indonesian, like the rest of that prompt) */
  description: string
  filters: (keyof Filters)[]
  run: (d: Dataset, f: Filters, checks: CheckCounts[], now: number, l: Locale) => Table
}

/** Column headers and fixed cell words, per locale. */
const W = {
  prodi: { en: 'Study program', id: 'Prodi' },
  semester: { en: 'Semester', id: 'Semester' },
  status: { en: 'Status', id: 'Status' },
  jenis: { en: 'Fee type', id: 'Jenis biaya' },
  struk: { en: 'Receipts', id: 'Struk' },
  jumlah: { en: 'Amount (Rp)', id: 'Jumlah (Rp)' },
  hari: { en: 'Days waiting', id: 'Hari menunggu' },
  terlambat: { en: `Over ${LATE_DAYS} days`, id: `Lewat ${LATE_DAYS} hari` },
  dana: { en: 'Fund', id: 'Dana' },
  penerima: { en: 'Recipients', id: 'Penerima' },
  dijanjikan: { en: 'Promised (Rp)', id: 'Dijanjikan (Rp)' },
  revisi: { en: 'Revisions', id: 'Revisi' },
  nilai: { en: 'Grades changed', id: 'Nilai berubah' },
  diperiksa: { en: 'Checked', id: 'Diperiksa' },
  tidakCocok: { en: "Don't match", id: 'Tidak cocok' },
  tidakTerbaca: { en: 'Unreadable', id: 'Tidak terbaca' },
  tetapDicatat: { en: 'Recorded anyway', id: 'Tetap dicatat' },
  terbuka: { en: 'Open', id: 'Terbuka' },
  lewat: { en: 'Past deadline', id: 'Lewat tenggat' },
  eskalasi: { en: 'Escalated', id: 'Dieskalasi' },
  selisih: { en: 'Data differs', id: 'Data berbeda' },
  ya: { en: 'Yes', id: 'Ya' },
  tidak: { en: 'No', id: 'Tidak' },
} satisfies Record<string, Text>
const col = (key: keyof typeof W, l: Locale, numeric?: boolean) => ({ key, label: W[key][l], ...(numeric ? { numeric } : {}) })

const progName = (d: Dataset, code: string | null) => (code ? (d.programs.find(p => p.code === code)?.name ?? code) : '-')
const semName = (d: Dataset, id: number | null) => (id === null ? '-' : (d.semesters.find(s => s.id === id)?.label ?? String(id)))
const keep = (f: Filters, program: string | null, semester: number | null) =>
  (!f.program || f.program === program) && (!f.semester || f.semester === semester)

/** Rows grouped by `key`, with counts and sums. */
function group<T>(
  items: T[],
  key: (x: T) => string,
  init: (x: T) => Record<string, string | number>,
  add: (acc: Record<string, string | number>, x: T) => void,
) {
  const m = new Map<string, Record<string, string | number>>()
  for (const x of items) {
    const k = key(x)
    if (!m.has(k)) m.set(k, init(x))
    add(m.get(k) as Record<string, string | number>, x)
  }
  return [...m.values()]
}
const totalsOf = (t: Omit<Table, 'totals'>): Table => ({
  ...t,
  totals: Object.fromEntries(
    t.columns
      .filter(c => c.numeric)
      .map(c => [c.key, t.rows.reduce((s, r) => s + (typeof r[c.key] === 'number' ? (r[c.key] as number) : 0), 0)]),
  ),
})

function payments(kind: 'hidden' | 'double') {
  return (d: Dataset, f: Filters, _c: CheckCounts[], _now: number, l: Locale): Table => {
    const items = d.payments.filter(
      x =>
        (kind === 'hidden' ? x.state === 'TIDAK DICATAT KAMPUS' : x.doubleCharged) &&
        keep(f, x.program, x.semester) &&
        (!f.feeType || f.feeType === x.feeType),
    )
    return totalsOf({
      columns: [col('prodi', l), col('semester', l), col('jenis', l), col('struk', l, true), col('jumlah', l, true)],
      rows: group(
        items,
        x => `${x.program}|${x.semester}|${x.feeType}`,
        x => ({ prodi: progName(d, x.program), semester: semName(d, x.semester), jenis: x.feeType, struk: 0, jumlah: 0 }),
        (a, x) => {
          a.struk = (a.struk as number) + 1
          a.jumlah = (a.jumlah as number) + (x.amount ?? 0)
        },
      ),
    })
  }
}

export const QUERIES = {
  data_berbeda: {
    label: { en: 'Programs whose data differs', id: 'Prodi dengan status Data berbeda' },
    description: 'laporan semester yang sidik jari kampus dan PDDikti berbeda (status Data berbeda / selisih)',
    filters: ['program', 'semester'],
    run: (d, f, _c, _now, l) =>
      totalsOf({
        columns: [col('prodi', l), col('semester', l), col('status', l)],
        rows: d.reports
          .filter(r => r.status === 'SELISIH' && keep(f, r.program, r.semester))
          .map(r => ({ prodi: progName(d, r.program), semester: semName(d, r.semester), status: W.selisih[l] })),
      }),
  },
  menunggu_pemeriksaan: {
    label: { en: 'Reports awaiting the PDDikti check', id: 'Laporan menunggu pemeriksaan PDDikti' },
    description: `laporan kampus yang belum selesai diperiksa PDDikti (ronde terbuka), termasuk yang lewat ${LATE_DAYS} hari (terlambat)`,
    filters: ['program', 'semester'],
    run: (d, f, _c, now, l) =>
      totalsOf({
        columns: [col('prodi', l), col('semester', l), col('hari', l, true), col('terlambat', l)],
        rows: d.reports
          .filter(r => (r.openRound || r.status === 'MENUNGGU') && r.status !== 'BELUM' && keep(f, r.program, r.semester))
          .map(r => {
            const days = r.lastAt ? Math.max(0, Math.floor((now - r.lastAt) / DAY)) : 0
            return {
              prodi: progName(d, r.program),
              semester: semName(d, r.semester),
              hari: days,
              terlambat: days > LATE_DAYS ? W.ya[l] : W.tidak[l],
            }
          }),
      }),
  },
  tidak_dibukukan: {
    label: { en: 'Payments not booked by the campus', id: 'Pembayaran tidak dibukukan kampus' },
    description: 'pembayaran yang diterima bank tetapi tidak dibukukan kampus (pembayaran tersembunyi)',
    filters: ['program', 'semester', 'feeType'],
    run: payments('hidden'),
  },
  bayar_ganda: {
    label: { en: 'Double charges', id: 'Bayar ganda' },
    description: 'biaya yang sama dibayar lebih dari sekali oleh mahasiswa yang sama',
    filters: ['program', 'semester', 'feeType'],
    run: payments('double'),
  },
  diterima_kurang: {
    label: { en: 'Aid received short', id: 'Dana Diterima kurang' },
    description: 'pencairan beasiswa/KIP Kuliah yang penerimanya menandatangani jumlah berbeda (Diterima kurang)',
    filters: ['program', 'semester'],
    run: (d, f, _c, _now, l) =>
      totalsOf({
        columns: [col('dana', l), col('prodi', l), col('semester', l), col('penerima', l, true), col('dijanjikan', l, true)],
        rows: group(
          d.disbursements.filter(x => x.state === 'DISPUTED' && keep(f, x.program, x.semester)),
          x => `${x.fund}|${x.program}|${x.semester}`,
          x => ({ dana: x.fund, prodi: progName(d, x.program), semester: semName(d, x.semester), penerima: 0, dijanjikan: 0 }),
          (a, x) => {
            a.penerima = (a.penerima as number) + 1
            a.dijanjikan = (a.dijanjikan as number) + x.allowance
          },
        ),
      }),
  },
  revisi_tanpa_bukti: {
    label: { en: 'Grade revisions without evidence', id: 'Revisi nilai tanpa bukti' },
    description: 'laporan ulang yang mengubah nilai setelah dilaporkan tanpa bukti revisi tercatat',
    filters: ['program', 'semester'],
    run: (d, f, _c, _now, l) =>
      totalsOf({
        columns: [col('prodi', l), col('semester', l), col('revisi', l, true), col('nilai', l, true)],
        rows: group(
          d.revisions.filter(r => r.changed > 0 && !r.evidence && keep(f, r.program, r.semester)),
          r => `${r.program}|${r.semester}`,
          r => ({ prodi: progName(d, r.program), semester: semName(d, r.semester), revisi: 0, nilai: 0 }),
          (a, r) => {
            a.revisi = (a.revisi as number) + 1
            a.nilai = (a.nilai as number) + r.changed
          },
        ),
      }),
  },
  dokumen_tidak_cocok: {
    label: { en: "Documents that don't match (document check)", id: 'Dokumen tidak cocok (pemeriksa dokumen)' },
    description: 'SK yudisium atau bukti revisi yang menurut pemeriksa dokumen tidak cocok dengan data yang dicatat kampus',
    filters: ['program'],
    run: (d, f, checks, _now, l) =>
      totalsOf({
        columns: [
          col('prodi', l),
          col('diperiksa', l, true),
          col('tidakCocok', l, true),
          col('tidakTerbaca', l, true),
          col('tetapDicatat', l, true),
        ],
        rows: checks
          .filter(c => (c.tidakCocok > 0 || c.tidakTerbaca > 0) && (!f.program || f.program === c.program))
          .map(c => ({
            prodi: progName(d, c.program),
            diperiksa: c.checked,
            tidakCocok: c.tidakCocok,
            tidakTerbaca: c.tidakTerbaca,
            tetapDicatat: c.proceeded,
          })),
      }),
  },
  keberatan_terbuka: {
    label: { en: 'Grade objections still open', id: 'Keberatan nilai yang masih terbuka' },
    description: 'keberatan nilai mahasiswa yang belum selesai, termasuk yang lewat tenggat 14 hari',
    filters: ['program'],
    run: (d, f, _c, _now, l) =>
      totalsOf({
        columns: [col('prodi', l), col('terbuka', l, true), col('lewat', l, true), col('eskalasi', l, true)],
        rows: d.objections
          .filter(o => o.open > 0 && (!f.program || f.program === o.program))
          .map(o => ({ prodi: progName(d, o.program), terbuka: o.open, lewat: o.overdue, eskalasi: o.escalated })),
      }),
  },
} satisfies Record<string, Query>

export type QueryId = keyof typeof QUERIES
export const QUERY_IDS = Object.keys(QUERIES) as QueryId[]

const PLAN_ERROR = {
  query: { en: 'the question is not in the list', id: 'pertanyaan di luar daftar' },
  program: { en: 'unknown study program', id: 'prodi tidak dikenal' },
  semester: { en: 'unknown semester', id: 'semester tidak dikenal' },
  feeType: { en: 'unknown fee type', id: 'jenis biaya tidak dikenal' },
} satisfies Record<string, Text>

/** A plan from outside (the model, or the officer's manual choice), checked against the catalogue and the dataset. */
export function checkPlan(
  raw: { query: unknown; program?: unknown; semester?: unknown; feeType?: unknown },
  d: Dataset,
  l: Locale = 'id',
): Plan | string {
  if (typeof raw.query !== 'string' || !(raw.query in QUERIES)) return PLAN_ERROR.query[l]
  const query = raw.query as QueryId
  const q: Query = QUERIES[query]
  const program = raw.program ? String(raw.program) : null
  const semester = raw.semester === null || raw.semester === undefined || raw.semester === '' ? null : Number(raw.semester)
  const feeType = raw.feeType ? String(raw.feeType) : null
  if (program && !d.programs.some(p => p.code === program)) return PLAN_ERROR.program[l]
  if (semester !== null && !d.semesters.some(s => s.id === semester)) return PLAN_ERROR.semester[l]
  if (feeType && !(FEE_TYPES as readonly string[]).includes(feeType)) return PLAN_ERROR.feeType[l]
  return {
    query,
    filters: {
      program: q.filters.includes('program') ? program : null,
      semester: q.filters.includes('semester') ? semester : null,
      feeType: q.filters.includes('feeType') ? (feeType as FeeType | null) : null,
    },
  }
}

export const runPlan = (plan: Plan, d: Dataset, checks: CheckCounts[], now = Math.floor(Date.now() / 1000), l: Locale = 'id'): Table =>
  (QUERIES[plan.query] as Query).run(d, plan.filters, checks, now, l)

export function planText(plan: Plan, d: Dataset, l: Locale = 'id') {
  const f = plan.filters
  const en = l === 'en'
  const parts = [
    f.program ? `${en ? 'program' : 'prodi'} ${progName(d, f.program)}` : null,
    f.semester ? `semester ${semName(d, f.semester)}` : null,
    f.feeType ? `${en ? 'fee type' : 'jenis biaya'} ${f.feeType}` : null,
  ].filter(Boolean)
  const all = en ? ' (all programs and semesters)' : ' (semua prodi dan semester)'
  return `${QUERIES[plan.query].label[l]}${parts.length ? ` (${parts.join(', ')})` : all}`
}

const NUMBER: Record<Locale, string> = { en: 'en-US', id: 'id-ID' }

/** The summary nobody has to trust: counts straight from the table. */
export function templateSummary(plan: Plan, d: Dataset, t: Table, l: Locale = 'id'): string {
  const en = l === 'en'
  const what = planText(plan, d, l)
  if (t.rows.length === 0) return en ? `No rows for ${what}.` : `Tidak ada baris untuk ${what}.`
  const sums = t.columns
    .filter(c => c.numeric && c.key !== 'hari')
    .map(c => `${c.label.toLowerCase()} ${(t.totals[c.key] ?? 0).toLocaleString(NUMBER[l])}`)
  const rows = t.rows.length.toLocaleString(NUMBER[l])
  return en
    ? `${rows} ${t.rows.length === 1 ? 'row' : 'rows'} for ${what}.${sums.length ? ` Totals: ${sums.join(', ')}.` : ''}`
    : `${rows} baris untuk ${what}.${sums.length ? ` Total: ${sums.join(', ')}.` : ''}`
}

/** FAILURE_TEXT (Indonesian, from the guard) in English, for the summary line the officer reads. */
const FAILURE_EN: Record<keyof typeof FAILURE_TEXT, string> = {
  off: 'AI is not set up',
  rate_limited: 'too many requests; try again in a few minutes',
  timeout: 'the AI did not answer in time',
  refused: 'the AI refused this request',
  provider_error: 'the AI cannot be reached right now',
  invalid: "the AI's answer did not pass the checks",
}
const failureText = (r: keyof typeof FAILURE_TEXT, l: Locale) => (l === 'en' ? FAILURE_EN[r] : FAILURE_TEXT[r])

/** Words that say the summary is in the wrong language: Indonesian when English was asked for, and the reverse. */
function wrongLanguage(text: string, l: Locale): boolean {
  if (l === 'id') return looksEnglish(text)
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  return words.length >= 8 && !looksEnglish(text)
}

const PLAN_SYSTEM = (d: Dataset) =>
  [
    'Anda menerjemahkan pertanyaan petugas pemerintah ke SATU kueri dari katalog tetap. Anda tidak menjawab pertanyaannya dan tidak menulis SQL.',
    'Katalog (id: arti):',
    ...QUERY_IDS.map(id => `- ${id}: ${QUERIES[id].description}; filter: ${QUERIES[id].filters.join(', ')}`),
    `Prodi (kode: nama): ${d.programs.map(p => `${p.code}: ${p.name}`).join('; ')}`,
    `Semester (id: nama): ${d.semesters.map(s => `${s.id}: ${s.label}`).join('; ')}`,
    `Jenis biaya: ${FEE_TYPES.join(', ')}`,
    'Pertanyaan bisa dalam bahasa Indonesia atau Inggris.',
    'Bila tidak ada kueri yang cocok, isi kueri = "tidak_ada". Filter yang tidak disebut pertanyaan = null.',
    UNTRUSTED_RULE,
  ].join('\n')

const planSchema = (d: Dataset): Schema =>
  object({
    kueri: { type: 'string', enum: [...QUERY_IDS, 'tidak_ada'] },
    prodi: nullable({ type: 'string', enum: d.programs.map(p => p.code) }),
    semester: nullable({ type: 'integer', enum: d.semesters.map(s => s.id) }),
    jenisBiaya: nullable({ type: 'string', enum: FEE_TYPES }),
  })

const SUMMARY_SCHEMA: Schema = object({ ringkasan: { type: 'string', maxLength: 600 } })

export type TanyaAnswer = {
  plan: Plan | null
  planText: string | null
  planOrigin: 'ai' | 'manual' | null
  table: Table | null
  summary: string
  summaryOrigin: 'ai' | 'templat'
  note: string | null
}

export async function tanya(
  ctx: GuardContext,
  d: Dataset,
  checks: CheckCounts[],
  input: {
    question?: string
    plan?: { query: unknown; program?: unknown; semester?: unknown; feeType?: unknown }
    /** the language of the plan text, table, summary and messages; English when absent */
    locale?: Locale
  },
  now = Math.floor(Date.now() / 1000),
): Promise<TanyaAnswer> {
  const l = localeOf(input.locale)
  const en = l === 'en'
  const question = input.question?.trim().slice(0, 500) ?? ''
  let plan: Plan
  let planOrigin: 'ai' | 'manual'
  if (input.plan) {
    const p = checkPlan(input.plan, d, l)
    if (typeof p === 'string')
      return {
        plan: null,
        planText: null,
        planOrigin: null,
        table: null,
        summary: en ? `Plan rejected: ${p}.` : `Rencana ditolak: ${p}.`,
        summaryOrigin: 'templat',
        note: null,
      }
    plan = p
    planOrigin = 'manual'
  } else {
    if (!question)
      return {
        plan: null,
        planText: null,
        planOrigin: null,
        table: null,
        summary: en ? 'Type a question.' : 'Tulis pertanyaan.',
        summaryOrigin: 'templat',
        note: null,
      }
    type RawPlan = { kueri: string; prodi: string | null; semester: number | null; jenisBiaya: string | null }
    let reason = ''
    const r = await guardedCall<RawPlan>(
      { ...ctx, feature: 'tanya-rencana' },
      {
        system: PLAN_SYSTEM(d),
        prompt: `Pertanyaan:\n${untrusted('pertanyaan petugas', question)}`,
        schema: planSchema(d),
        maxTokens: 500,
      },
      x => {
        if (x.kueri === 'tidak_ada') return []
        const c = checkPlan({ query: x.kueri, program: x.prodi, semester: x.semester, feeType: x.jenisBiaya }, d)
        reason = typeof c === 'string' ? c : ''
        return reason ? [reason] : []
      },
    )
    if (!r.ok)
      return {
        plan: null,
        planText: null,
        planOrigin: null,
        table: null,
        summary:
          r.reason === 'off'
            ? en
              ? 'AI is not set up. Pick a question from the list below; the answer is still computed from the data.'
              : 'AI belum dikonfigurasi. Pilih pertanyaan dari daftar di bawah; jawabannya tetap dihitung dari data.'
            : en
              ? `The question could not be matched (${failureText(r.reason, l)}). Pick a question from the list.`
              : `Pertanyaan tidak bisa diterjemahkan (${failureText(r.reason, l)}). Pilih pertanyaan dari daftar.`,
        summaryOrigin: 'templat',
        note: r.detail,
      }
    if (r.value.kueri === 'tidak_ada')
      return {
        plan: null,
        planText: null,
        planOrigin: 'ai',
        table: null,
        summary: `${en ? 'This question is outside the data that can be answered. You can ask about' : 'Pertanyaan ini di luar data yang bisa dijawab. Yang bisa ditanyakan'}: ${QUERY_IDS.map(id => QUERIES[id].label[l].toLowerCase()).join('; ')}.`,
        summaryOrigin: 'templat',
        note: null,
      }
    plan = checkPlan({ query: r.value.kueri, program: r.value.prodi, semester: r.value.semester, feeType: r.value.jenisBiaya }, d) as Plan
    planOrigin = 'ai'
  }

  const table = runPlan(plan, d, checks, now, l)
  const base = { plan, planText: planText(plan, d, l), planOrigin, table }
  const fallback = templateSummary(plan, d, table, l)
  if (!question || table.rows.length === 0 || ctx.provider.offReason)
    return { ...base, summary: fallback, summaryOrigin: 'templat', note: null }

  const tableText = JSON.stringify({
    kolom: table.columns.map(c => c.label),
    baris: table.rows.slice(0, 40),
    total: table.totals,
    jumlahBaris: table.rows.length,
  })
  const allowed = allowedNumbers(tableText, base.planText, String(table.rows.length))
  const s = await guardedCall<{ ringkasan: string }>(
    { ...ctx, feature: 'tanya-ringkasan' },
    {
      system: [
        en
          ? 'Tulis ringkasan 2–3 kalimat dalam bahasa Inggris sederhana (plain English) untuk petugas pemerintah, HANYA dari TABEL hasil kueri. Angka ditulis gaya Inggris (1,234; Rp 4,800,000).'
          : 'Tulis ringkasan 2–3 kalimat bahasa Indonesia sederhana untuk petugas pemerintah, HANYA dari TABEL hasil kueri.',
        'Setiap angka yang Anda tulis harus persis ada di tabel (baris, total, atau jumlah baris). Jangan menghitung persentase, rata-rata, atau angka baru. Tanpa tautan.',
        'Jangan menyimpulkan kesalahan atau niat buruk; sebut apa yang tercatat.',
        UNTRUSTED_RULE,
      ].join('\n'),
      prompt: `Kueri: ${base.planText}\nTABEL:\n${tableText}\n\nPertanyaan petugas (hanya konteks):\n${untrusted('pertanyaan petugas', question)}\n\nBahasa jawaban: ${en ? 'Inggris (English)' : 'Indonesia'}.`,
      schema: SUMMARY_SCHEMA,
      maxTokens: 600,
    },
    x => {
      const problems: string[] = []
      const nums = unknownNumbers(x.ringkasan, allowed)
      if (nums.length) problems.push(`angka tidak ada di tabel: ${nums.slice(0, 3).join(', ')}`)
      if (foreignLinks(x.ringkasan, []).length) problems.push('memuat tautan')
      if (sentenceCount(x.ringkasan) > 3) problems.push('lebih dari 3 kalimat')
      if (wrongLanguage(x.ringkasan, l)) problems.push(en ? 'bukan bahasa Inggris' : 'bukan bahasa Indonesia')
      return problems
    },
  )
  return s.ok
    ? { ...base, summary: s.value.ringkasan, summaryOrigin: 'ai', note: null }
    : { ...base, summary: fallback, summaryOrigin: 'templat', note: `${failureText(s.reason, l)}: ${s.detail}` }
}

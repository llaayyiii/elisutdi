import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createT, type Locale } from '../lib/i18n/core.ts'
import { makeFormat } from '../lib/i18n/format.ts'
import { type Messages, messages } from '../lib/i18n/messages/index.ts'
import { auditIdentity, auditReport, campusPaymentsReport, fundsReport, objectionsReport, statusReport } from '../lib/reports/builders.ts'
import { reportPdf, textWidth, winAnsi, wrapText } from '../lib/reports/pdf.ts'
import { CSV_BOM, csvField, isoWib, type Report, reportCsv, reportFileName } from '../lib/reports/report.ts'
import type { AuditRow, Batch, BatchItem, LedgerRow } from '../lib/services.ts'

const i18n = (locale: Locale) => ({ t: createT<Messages>(messages[locale], locale), f: makeFormat(locale) })
const en = i18n('en')
const AT = new Date('2026-11-21T03:04:00Z') // 10:04 WIB
const programName = (p: string) => (p === 'KSA/S1-INFORMATIKA' ? 'Kampus Simulasi A · S1 Informatika' : p)
const base = { generatedAt: AT, programName, ...en }
const RECEIPT = `0x${'ab'.repeat(32)}`

/** Parses one CSV line (RFC 4180 quoting). */
function fields(line: string) {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}
const table = (csv: string) => csv.slice(CSV_BOM.length).split('\r\n').filter(Boolean).map(fields)

const audit = (over: Partial<AuditRow>): AuditRow => ({
  program: 'KSA/S1-INFORMATIKA',
  receipt: RECEIPT,
  feeType: 'UKT',
  bankAt: 1_790_000_000,
  campusAt: 1_790_000_100,
  state: 'COCOK',
  nim: null,
  nimMasked: '2305••••02',
  semester: 20251,
  payer: 'MAHASISWA',
  amount: 4_800_000,
  paidAt: 1_790_000_000,
  kip: false,
  fundId: null,
  flags: [],
  refund: null,
  doubleCharged: false,
  clean: true,
  ...over,
})

test('CSV: BOM, headers as given, CRLF, quoting, numbers as numbers, dates in WIB, no formulas', () => {
  const csv = reportCsv({
    columns: [
      { key: 'a', label: 'Nama, lengkap' },
      { key: 'n', label: 'Jumlah (Rp)', kind: 'rupiah' },
      { key: 'd', label: 'Waktu', kind: 'date' },
    ],
    rows: [
      { a: 'Siti "Rahma"', n: 4800000, d: 1_790_000_000 },
      { a: '=HYPERLINK("x")', n: null, d: null },
    ],
  })
  assert.ok(csv.startsWith('\ufeff"Nama, lengkap"'))
  assert.ok(csv.endsWith('\r\n'))
  const rows = table(csv)
  assert.deepEqual(rows[0], ['Nama, lengkap', 'Jumlah (Rp)', 'Waktu'])
  assert.deepEqual(rows[1], ['Siti "Rahma"', '4800000', isoWib(new Date(1_790_000_000_000))])
  assert.deepEqual(rows[2], ['\'=HYPERLINK("x")', '', ''])
  assert.equal(csvField('-5', 'int'), '-5', 'numbers keep their sign')
  assert.equal(isoWib(AT), '2026-11-21 10:04')
  assert.equal(reportFileName({ slug: 'status-prodi', generatedAt: AT }, 'pdf'), 'status-prodi-2026-11-21.pdf')
})

test('audit export: clean receipts stay masked even if a NIM is present; findings show the NIM', () => {
  assert.equal(auditIdentity({ clean: true, nim: '2305110001', nimMasked: '2305••••01' }, en.t), '2305••••01')
  assert.equal(auditIdentity({ clean: true, nim: '2305110001', nimMasked: null }, en.t), 'hidden')
  assert.equal(auditIdentity({ clean: false, nim: '2305110001', nimMasked: '2305••••01' }, en.t), '2305110001')
  assert.equal(auditIdentity({ clean: false, nim: null, nimMasked: null }, en.t), 'unknown to the bank')

  const rows = [
    // a clean row that (wrongly) still carries a NIM: the export must not show it
    audit({ nim: '2305110009', receipt: `0x${'01'.repeat(32)}` }),
    audit({
      clean: false,
      state: 'TIDAK DICATAT KAMPUS',
      campusAt: 0,
      nim: '2305110001',
      receipt: `0x${'02'.repeat(32)}`,
      paidAt: 1_790_000_500,
    }),
    audit({
      clean: false,
      nim: '2305110002',
      doubleCharged: true,
      flags: [{ kind: 'BAYAR_GANDA', detail: {} }],
      refund: { state: 'REFUND_RECORDED', amount: 4_800_000, requestedAt: null },
      receipt: `0x${'03'.repeat(32)}`,
      paidAt: 1_790_000_400,
    }),
    audit({ kip: true, fundId: '0xF0', payer: 'KIP', nim: null, receipt: `0x${'04'.repeat(32)}`, feeType: 'UKT', paidAt: 1_790_000_300 }),
  ]
  const r = auditReport(rows, {}, { ...base, fundName: id => (id === '0xF0' ? 'KIP Kuliah 2025 · Puslapdik' : null) })
  const csv = reportCsv(r)
  assert.doesNotMatch(csv, /2305110009/, 'a clean row never shows its NIM')
  const t = table(csv)
  const head = t[0]!
  const col = (name: string) => head.indexOf(name)
  assert.deepEqual(head.slice(0, 4), ['Payment time', 'Program', 'Student (NIM)', 'Fee type'])
  const byReceipt = new Map(t.slice(1).map(row => [row[col('Receipt')], row]))
  const hidden = byReceipt.get(`0x${'02'.repeat(32)}`)!
  assert.equal(hidden[col('Student (NIM)')], '2305110001')
  assert.equal(hidden[col('Status on the ELISE network')], 'Not booked by the campus')
  assert.equal(hidden[col('Findings')], 'Not booked')
  assert.equal(hidden[col('Fee type')], 'Tuition (UKT)')
  assert.equal(hidden[col('Semester')], 'Odd 2025/2026')
  const double = byReceipt.get(`0x${'03'.repeat(32)}`)!
  assert.equal(double[col('Findings')], 'Double charge; Refund')
  assert.equal(double[col('Refund')], 'Refund awaiting confirmation')
  assert.equal(double[col('Payer')], 'Student')
  const clean = byReceipt.get(`0x${'01'.repeat(32)}`)!
  assert.equal(clean[col('Student (NIM)')], '2305••••02')
  assert.equal(clean[col('Payer')], 'hidden')
  assert.equal(clean[col('Amount (Rp)')], '4800000')
  assert.equal(byReceipt.get(`0x${'04'.repeat(32)}`)![col('Payer')], 'KIP Kuliah 2025 · Puslapdik')
  assert.equal(t[1]![col('Receipt')], `0x${'02'.repeat(32)}`, 'newest payment first')
  assert.deepEqual(r.summary?.slice(0, 3), [
    ['Receipts', '4'],
    ['Not booked by the campus', '1'],
    ['Double charge', '1'],
  ])
  assert.equal(r.slug, 'payment-audit')

  // filters: only what was asked for, and the filters are named in the report
  const only = auditReport(rows, { finding: 'TIDAK_DIBUKUKAN', fee: 'UKT' }, { ...base, fundName: () => null })
  assert.equal(only.rows.length, 1)
  assert.deepEqual(only.filters, [
    ['Program', 'All'],
    ['Fee type', 'Tuition (UKT)'],
    ['Findings', 'Not booked'],
  ])
  assert.equal(auditReport(rows, { fee: 'WISUDA' }, { ...base, fundName: () => null }).rows.length, 0)

  // the same export in Indonesian: Indonesian headers, glossary words and semester names
  const id = auditReport(rows, { fee: 'UKT' }, { ...base, ...i18n('id'), fundName: () => null })
  const idTable = table(reportCsv(id))
  assert.deepEqual(idTable[0]!.slice(0, 4), ['Waktu bayar', 'Prodi', 'Mahasiswa (NIM)', 'Jenis biaya'])
  const idRow = idTable.find(row => row[idTable[0]!.indexOf('Struk')] === `0x${'02'.repeat(32)}`)!
  assert.equal(idRow[idTable[0]!.indexOf('Status di jaringan ELISE')], 'Tidak dibukukan kampus')
  assert.equal(idRow[idTable[0]!.indexOf('Semester')], 'Ganjil 2025/2026')
  assert.deepEqual(id.filters[0], ['Prodi', 'Semua'])
  assert.equal(id.slug, 'audit-pembayaran')
})

test('status export: late and open rounds, revisions without evidence, objections per program', () => {
  const g = (semester: number, over: object) => ({
    ok: true as const,
    program: 'KSA/S1-INFORMATIKA',
    semester,
    status: 'SELARAS' as const,
    countDiff: 0,
    aligned: true,
    reports: 1,
    checks: 1,
    openRound: false,
    lastAt: 1_790_000_000,
    ...over,
  })
  const r = statusReport(
    [
      g(20242, {}),
      g(20251, { status: 'MENUNGGU', checks: 0, openRound: true }),
      g(20252, { status: 'MENUNGGU', reports: 0, checks: 0, lastAt: null }),
      { ok: false, program: 'KSB/S1-SI', semester: 20251, error: 'RPC mati' },
    ],
    {
      revisions: [
        {
          program: 'KSA/S1-INFORMATIKA',
          result: {
            ok: true,
            data: { program: 'KSA/S1-INFORMATIKA', revisions: 2, changedGrades: 3, revisionsWithoutEvidence: 1, changedWithoutEvidence: 1 },
          },
        },
      ],
      objections: [{ program: 'KSA/S1-INFORMATIKA', open: 2, overdue: 1, escalated: 0, resolved: 1 }],
    },
    {},
    base,
  )
  const t = table(reportCsv(r))
  const col = (n: string) => t[0]!.indexOf(n)
  assert.deepEqual(
    t.slice(1).map(x => [x[col('Semester')], x[col('Status')], x[col('Check')]]),
    [
      ['Even 2024/2025', 'Verified', ''],
      ['Odd 2025/2026', 'Awaiting review', 'Awaiting the PDDikti check'],
      ['Even 2025/2026', 'Not reported', ''],
      ['Odd 2025/2026', 'Could not be read', 'RPC mati'],
    ],
  )
  assert.equal(t[1]![col('Grades changed without evidence (program)')], '1')
  assert.equal(t[1]![col('Overdue objections (program)')], '1')
  assert.equal(t[4]![col('Open objections (program)')], '', 'unknown stays empty, not 0')
  assert.equal(
    statusReport([g(20242, {}), g(20251, { reports: 0, lastAt: null })], { revisions: [], objections: [] }, { status: 'BELUM' }, base).rows
      .length,
    1,
  )
})

test('funds export: counts per fund and semester from the chain states, no NIM', () => {
  const item = (nim: string, over: Partial<BatchItem>): BatchItem => ({
    id: 1,
    nim,
    program: 'KSA/S1-INFORMATIKA',
    result: 'LULUS',
    reason: 'ok',
    wallet: '0x0',
    golongan: 3,
    allowance: 950_000,
    state: 'paid',
    onChain: 'SETTLED',
    acknowledgement: 'PENDING',
    ackDueAt: null,
    receipt: null,
    cancelReason: null,
    error: null,
    ...over,
  })
  const batch: Batch = {
    id: 1,
    fundId: '0xAA',
    semester: 20251,
    createdAt: '2026-01-01',
    items: [
      item('2305110002', { onChain: 'ACKNOWLEDGED', acknowledgement: 'ACKNOWLEDGED' }),
      item('2305110003', { onChain: 'DISPUTED', acknowledgement: 'DISPUTED' }),
      item('2305110004', { acknowledgement: 'OVERDUE' }),
      item('2305110005', { onChain: 'AUTHORIZED', state: 'authorized', acknowledgement: null }),
      item('2305110006', { result: 'DITAHAN', onChain: null, state: 'held', acknowledgement: null }),
    ],
  }
  const funder = { code: 'PUSLAPDIK', name: 'Puslapdik' }
  const r = fundsReport(
    [{ fund_id: '0xaa', code: 'KIP-2025', name: 'KIP Kuliah 2025', state: 'created', error: null, created_at: '', funder }],
    [{ ...batch, funder }],
    {},
    base,
  )
  assert.equal(r.rows.length, 1)
  const row = r.rows[0]!
  assert.equal(row.fund, 'KIP Kuliah 2025')
  assert.deepEqual(
    [row.checked, row.eligible, row.held, row.authorized, row.settled, row.acknowledged, row.disputed, row.overdue],
    [5, 4, 1, 1, 1, 1, 1, 1],
  )
  assert.equal(row.approvedAmount, 4 * 950_000)
  assert.equal(row.paidAmount, 3 * 950_000)
  assert.doesNotMatch(reportCsv(r), /230511000/)
  assert.equal(fundsReport([], [{ ...batch, funder }], { funder: 'PEMPROV' }, base).rows.length, 0)
})

test('campus exports: the payment book with names, objections without their text', () => {
  const row: LedgerRow = {
    receipt: RECEIPT,
    feeType: 'WISUDA',
    bankAt: 1_790_000_000,
    campusAt: 0,
    state: 'TIDAK DICATAT KAMPUS',
    record: {
      nim: '2305110001',
      semester: 20251,
      payer: 'MAHASISWA',
      amount: 750_000,
      paidAt: 1_790_000_000,
      golongan: null,
      bookState: 'received',
    },
    refund: null,
    doubleCharged: false,
  }
  const book = campusPaymentsReport(
    [row],
    { settlements: [], refunds: [], names: new Map([['2305110001', 'Ahmad Fauzi']]) },
    {},
    { ...base, program: 'KSA/S1-INFORMATIKA' },
  )
  const t = table(reportCsv(book))
  assert.equal(t[1]![t[0]!.indexOf('Name')], 'Ahmad Fauzi')
  assert.equal(t[1]![t[0]!.indexOf('Status on the ELISE network')], 'Not booked by the campus')
  assert.equal(t[1]![t[0]!.indexOf('Fee type')], 'Graduation ceremony')
  assert.equal(book.subtitle, 'Kampus Simulasi A · S1 Informatika')

  const o = {
    id: 3,
    nim: '2305110003',
    semester: 20251,
    courseCode: 'IF2203',
    courseName: 'Basis Data',
    kind: 1,
    state: 'FILED' as const,
    overdue: true,
    student: '0x',
    subject: '0x',
    evidenceHash: '0x',
    text: 'RAHASIA alasan mahasiswa',
    document: null,
    statementOk: true,
    outcome: null,
    filedAt: 1_790_000_000,
    updatedAt: 1_790_000_000,
    fileTx: null,
    trail: [],
  }
  const obj = objectionsReport(
    [o, { ...o, id: 4, state: 'RESOLVED', overdue: false, outcome: 'DITERIMA' }],
    new Map(),
    { state: 'TERLAMBAT' },
    { ...base, program: 'KSA/S1-INFORMATIKA' },
  )
  assert.equal(obj.rows.length, 1)
  assert.doesNotMatch(reportCsv(obj), /RAHASIA/)
  assert.equal(table(reportCsv(obj))[1]![6], 'Filed')
  assert.equal(table(reportCsv(obj))[1]![7], 'Yes')
  assert.deepEqual(obj.filters, [['Status', 'Overdue']])
})

test('report PDF: A4, title, filters, time, source, page numbers on every page', () => {
  const report: Report = {
    slug: 'test',
    title: 'Payment audit',
    subtitle: 'Government · LLDIKTI',
    filters: [['Fee type', 'UKT']],
    source: 'Read from the ELISE network and the partner bank service (bank-gateway).',
    generatedAt: AT,
    summary: [['Receipts', '120']],
    columns: [
      { key: 'a', label: 'Student (NIM)' },
      { key: 'b', label: 'Amount (Rp)', kind: 'rupiah' },
    ],
    rows: Array.from({ length: 120 }, (_, i) => ({ a: `2305${String(i).padStart(6, '0')} · Odd 2025/2026 – Rp`, b: 4_800_000 + i })),
    notes: ['The payer’s identity is hidden on clean receipts.'],
  }
  const text = Buffer.from(reportPdf(report, en)).toString('latin1')
  assert.ok(text.startsWith('%PDF-1.4'))
  const pages = Number(/\/Count (\d+)/.exec(text)?.[1])
  assert.ok(pages >= 3, `${pages} pages`)
  assert.equal(text.match(/\/MediaBox \[0 0 595\.28 841\.89\]/g)?.length, pages, 'A4 portrait for a narrow table')
  for (let i = 1; i <= pages; i++) assert.ok(text.includes(`(Page ${i} of ${pages}) Tj`), `page ${i}`)
  assert.match(text, /\(Payment audit\) Tj/)
  assert.match(text, /\(Fee type: UKT\) Tj/)
  assert.match(text, /\(Generated Nov 21, 2026, 10:04 AM WIB\) Tj/)
  assert.match(text, /Read from the ELISE network/)
  assert.match(text, /Rp 4,800,000/)
  assert.equal(text.match(/\(Student \\\(NIM\\\)\) Tj/g)?.length, pages, 'the table header repeats on every page')
  assert.ok(text.includes('\xb7') && text.includes('\x96'), 'middle dot and en dash in WinAnsi')
  // xref offsets point at their objects
  const xref = Number(/startxref\n(\d+)/.exec(text)?.[1])
  const entries = text.slice(xref).split('\n').slice(3, 8)
  for (const [i, line] of entries.entries()) assert.ok(text.slice(Number(line.slice(0, 10))).startsWith(`${i + 1} 0 obj`))

  const wide = { ...report, columns: Array.from({ length: 8 }, (_, i) => ({ key: `c${i}`, label: `Kolom ${i}` })), rows: [] }
  const w = Buffer.from(reportPdf(wide, en)).toString('latin1')
  assert.match(w, /\/MediaBox \[0 0 841\.89 595\.28\]/, 'landscape for a wide table')
  assert.match(w, /No data for this filter/)

  // in Indonesian: the page footer, the time and rupiah in Indonesian notation
  const id = Buffer.from(reportPdf({ ...report, rows: report.rows.slice(0, 2) }, i18n('id'))).toString('latin1')
  assert.ok(id.includes('(Halaman 1 dari 1) Tj'))
  assert.match(id, /\(Dibuat 21 Nov 2026, 10\.04 WIB\) Tj/)
  assert.match(id, /Rp 4\.800\.000/)
})

test('PDF text helpers', () => {
  assert.equal(winAnsi('Rp 4.800.000 · “ok” — €'), 'Rp 4.800.000 \xb7 \x93ok\x94 \x97 \x80')
  assert.equal(winAnsi('日本'), '??')
  assert.equal(textWidth('A', 10), 6.67)
  assert.equal(textWidth('A', 10, true), 7.22)
  assert.deepEqual(wrapText('satu dua tiga', textWidth('satu dua', 10), 10), ['satu dua', 'tiga'])
  assert.ok(wrapText('x'.repeat(100), 50, 10).every(l => textWidth(l, 10) <= 50))
})

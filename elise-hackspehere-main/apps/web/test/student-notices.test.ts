import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createT } from '../lib/i18n/core.ts'
import { makeFormat } from '../lib/i18n/format.ts'
import { type Messages, messages } from '../lib/i18n/messages/index.ts'
import type { ObjectionView } from '../lib/objections.ts'
import type { CardSummary, RefundView, Settlement, StudentDisbursement, Tariff } from '../lib/services.ts'
import { type NoticeInput, studentNotices as noticesIn } from '../lib/student-notices.ts'

const t = createT<Messages>(messages.en, 'en')
const f = makeFormat('en')
const studentNotices = (input: NoticeInput) => noticesIn(input, t, f)

const NOW = 1_800_000_000
const DAY = 86_400
const SEMESTER = 20251

const refund = (over: Partial<RefundView>): RefundView => ({
  receipt: '0xaa',
  program: 'KSA/S1-INFORMATIKA',
  refundReceipt: '0xbb',
  recipient: '0x01',
  amount: 2_500_000,
  amountHash: null,
  state: 'recorded',
  error: null,
  onChain: 'REFUND_RECORDED',
  semester: SEMESTER,
  requestedAt: new Date((NOW - DAY) * 1000).toISOString(),
  ...over,
})

const disbursement = (over: Partial<StudentDisbursement>): NoticeInput['disbursements'][number] => ({
  fundId: '0xf1',
  fundCode: 'KIP-KULIAH-2025',
  fundName: 'KIP Kuliah 2025',
  semester: SEMESTER,
  nim: '2305110002',
  program: 'KSA/S1-INFORMATIKA',
  nimHash: '0x02',
  wallet: '0x03',
  amount: 950_000,
  salt: '0x04',
  amountHash: '0x05',
  state: 'SETTLED',
  acknowledgement: 'PENDING',
  ackDueAt: NOW + 10 * DAY,
  settledAt: NOW - DAY,
  acknowledgedAt: null,
  receipt: null,
  transferSettlementId: null,
  cancelReason: null,
  funderName: 'Puslapdik Kemdikti',
  ...over,
})

const tariff = (feeType: Tariff['feeType'], golongan: number, amount: number): Tariff => ({
  academicYear: 2025,
  feeType,
  golongan,
  current: { amount, effectiveFrom: NOW - 100 * DAY },
  versions: [],
})

const paid = (feeType: string, semester = SEMESTER) =>
  ({ kind: 'PAYMENT', fee_type: feeType, semester, payer: 'MAHASISWA', amount: 1 }) as unknown as Settlement

const card = (over: Partial<CardSummary>): CardSummary => ({
  cardId: 1,
  nim: '2305110003',
  name: 'Dimas Pratama',
  holder: '0x06',
  status: 'aktif',
  semester: SEMESTER,
  validUntil: NOW + 200 * DAY,
  state: 'AKTIF',
  revoked: null,
  replacedBy: null,
  issueTx: null,
  createdAt: '',
  ...over,
})

const objection = (over: Partial<ObjectionView>) =>
  ({ id: 4, courseCode: 'IF2203', state: 'FILED', outcome: null, updatedAt: NOW - DAY, ...over }) as ObjectionView

const input = (over: Partial<NoticeInput>): NoticeInput => ({
  now: NOW,
  semesters: [20242, SEMESTER],
  graduated: false,
  refunds: [],
  disbursements: [],
  settlements: [],
  fees: [],
  cards: [],
  objections: [],
  ...over,
})

const kinds = (n: { id: string }[]) => n.map(x => x.id.split(':')[0])

test('nothing pending → no notices', () => {
  assert.deepEqual(studentNotices(input({})), [])
})

test('a refund and a scholarship waiting for the student link to where they are confirmed', () => {
  const n = studentNotices(input({ refunds: [refund({})], disbursements: [disbursement({})] }))
  assert.deepEqual(kinds(n), ['refund-menunggu', 'dana-menunggu'])
  assert.equal(n[0]?.href, '/mahasiswa/pembayaran')
  assert.match(n[0]?.title ?? '', /Refund of Rp 2,500,000 awaiting your confirmation/)
  assert.equal(n[1]?.href, '/mahasiswa/beasiswa')
  assert.equal(n[1]?.tone, 'todo')
  assert.match(n[1]?.title ?? '', /paid by the bank, awaiting your confirmation/)
  // past the deadline it turns into a warning, worded as in docs/istilah.md
  const late = studentNotices(input({ disbursements: [disbursement({ ackDueAt: NOW - DAY, acknowledgement: 'OVERDUE' })] }))
  assert.equal(late[0]?.tone, 'warn')
  assert.match(late[0]?.title ?? '', /confirmation overdue/)
  // confirmed or cancelled ones say nothing
  const done = [disbursement({ state: 'ACKNOWLEDGED' }), disbursement({ state: 'CANCELLED' }), disbursement({ state: 'AUTHORIZED' })]
  assert.deepEqual(studentNotices(input({ refunds: [refund({ onChain: 'REFUND_CONFIRMED' })], disbursements: done })), [])
})

test('"Received short" is shown with next steps while recent, then drops off', () => {
  const recent = studentNotices(
    input({
      refunds: [refund({ onChain: 'REFUND_DISPUTED' })],
      disbursements: [disbursement({ state: 'DISPUTED', acknowledgedAt: NOW - 2 * DAY })],
    }),
  )
  assert.deepEqual(kinds(recent), ['refund-kurang', 'dana-kurang'])
  for (const x of recent) {
    assert.equal(x.tone, 'warn')
    assert.match(x.title, /received short/i)
    assert.match(x.detail ?? '', /Keep your bank statement/)
  }
  assert.equal(recent[0]?.href, '/mahasiswa/pembayaran/kwitansi/0xaa?jenis=refund')
  assert.match(recent[1]?.detail ?? '', /contact Puslapdik Kemdikti/)
  const old = studentNotices(
    input({
      refunds: [refund({ onChain: 'REFUND_DISPUTED', requestedAt: new Date((NOW - 60 * DAY) * 1000).toISOString() })],
      disbursements: [disbursement({ state: 'DISPUTED', acknowledgedAt: NOW - 60 * DAY })],
    }),
  )
  assert.deepEqual(old, [])
})

test('bills: the latest semester’s UKT until paid; the graduation fee only after yudisium', () => {
  const fees = [tariff('UKT', 1, 500_000), tariff('UKT', 3, 2_400_000), tariff('WISUDA', 0, 750_000), tariff('KKN', 0, 300_000)]
  let n = studentNotices(input({ fees }))
  assert.deepEqual(
    n.map(x => x.id),
    [`tagihan:UKT:${SEMESTER}`],
  )
  assert.match(n[0]?.title ?? '', /Tuition \(UKT\) for Odd 2025\/2026 is unpaid/)
  assert.match(n[0]?.detail ?? '', /depending on your fee group/)
  n = studentNotices(input({ fees, graduated: true }))
  assert.deepEqual(kinds(n), ['tagihan', 'tagihan'])
  // paid by the student or by a scholarship: no notice
  assert.deepEqual(studentNotices(input({ fees, settlements: [paid('UKT')] })), [])
  // a payment for another semester does not count
  assert.equal(studentNotices(input({ fees, settlements: [paid('UKT', 20242)] })).length, 1)
})

test('a KTM ending within 30 days is flagged; later, expired or revoked cards are not', () => {
  const n = studentNotices(input({ cards: [card({ validUntil: NOW + 12 * DAY })] }))
  assert.equal(n[0]?.id, 'ktm-berakhir:1')
  assert.match(n[0]?.title ?? '', /ends in 12 days/)
  assert.equal(n[0]?.href, '/mahasiswa/ktm')
  const quiet = [card({}), card({ state: 'KEDALUWARSA', validUntil: NOW - DAY }), card({ state: 'DICABUT', validUntil: NOW + DAY })]
  assert.deepEqual(studentNotices(input({ cards: quiet })), [])
})

test('an answered objection asks to read the answer; a recent decision is reported', () => {
  const n = studentNotices(
    input({
      objections: [
        objection({ state: 'RESPONDED' }),
        objection({ id: 5, courseCode: 'IF2101', state: 'RESOLVED', outcome: 'DITERIMA' }),
        objection({ id: 6, state: 'RESOLVED', outcome: 'DITOLAK', updatedAt: NOW - 90 * DAY }),
        objection({ id: 7, state: 'FILED' }),
      ],
    }),
  )
  assert.deepEqual(
    n.map(x => x.id),
    ['keberatan-dijawab:4', 'keberatan-selesai:5'],
  )
  assert.match(n[0]?.title ?? '', /answered your objection on IF2203/)
  assert.match(n[1]?.title ?? '', /objection on IF2101 was accepted/)
  assert.ok(n.every(x => x.href === '/mahasiswa/keberatan'))
})

test('the same notices in Indonesian', () => {
  const id = (input: NoticeInput) => noticesIn(input, createT<Messages>(messages.id, 'id'), makeFormat('id'))
  const n = id(input({ refunds: [refund({})], fees: [tariff('UKT', 1, 500_000)] }))
  assert.match(n[0]?.title ?? '', /Refund Rp\s?2\.500\.000 menunggu konfirmasi/)
  assert.match(n[1]?.title ?? '', /UKT Ganjil 2025\/2026 belum dibayar/)
})

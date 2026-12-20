import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hex } from 'viem'
import { auditRows, auditState, maskNim } from '../src/index.ts'

const r = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const KSA = 'KSA/S1-INFORMATIKA'
const bank = (nim: string, payer = 'MAHASISWA') => ({ nim, semester: 20251, payer, amount: 4_800_000, at: 1, kip: payer === 'KIP' })
const row = (n: number, over: Partial<Parameters<typeof auditRows>[0][number]> = {}) => ({
  program: KSA,
  receipt: r(n),
  feeType: 'UKT',
  bankAt: 10,
  campusAt: 11,
  bank: bank(`23051100${n.toString().padStart(2, '0')}`),
  flags: [],
  refund: null,
  ...over,
})

test('state follows the two on-chain timestamps', () => {
  assert.equal(auditState(1, 2), 'COCOK')
  assert.equal(auditState(1, 0), 'TIDAK DICATAT KAMPUS')
  assert.equal(auditState(0, 2), 'TANPA KONFIRMASI BANK')
})

test('NIM is masked on clean rows and shown where the auditor must follow up', () => {
  assert.equal(maskNim('2305110002'), '2305••••02')
  const [clean, hidden, flagged] = auditRows([
    row(1),
    row(2, { campusAt: 0 }),
    row(3, { flags: [{ kind: 'TARIF_TIDAK_SESUAI', detail: {} }] }),
  ])
  assert.deepEqual([clean?.clean, clean?.nim, clean?.nimMasked], [true, null, '2305••••01'])
  assert.deepEqual([hidden?.state, hidden?.clean, hidden?.nim], ['TIDAK DICATAT KAMPUS', false, '2305110002'])
  assert.deepEqual([flagged?.clean, flagged?.nim], [false, '2305110003'])
})

test('a fee paid twice is a double charge until a refund is linked to one of the receipts', () => {
  const twice = auditRows([row(1, { bank: bank('2305110001') }), row(2, { bank: bank('2305110001', 'KIP') })])
  assert.deepEqual(
    twice.map(x => [x.doubleCharged, x.clean, x.kip]),
    [
      [true, false, false],
      [true, false, true],
    ],
  )
  const refunded = auditRows([
    row(1, { bank: bank('2305110001'), refund: { state: 'REFUND_RECORDED', amount: 4_800_000, requestedAt: null } }),
    row(2, { bank: bank('2305110001', 'KIP') }),
  ])
  assert.deepEqual(
    refunded.map(x => [x.doubleCharged, x.clean]),
    [
      [false, false],
      [false, true],
    ],
  )
})

test('a receipt only the campus booked has no bank details', () => {
  const [x] = auditRows([row(9, { bankAt: 0, bank: null })])
  assert.deepEqual([x?.state, x?.nim, x?.nimMasked, x?.amount, x?.clean], ['TANPA KONFIRMASI BANK', null, null, null, false])
})

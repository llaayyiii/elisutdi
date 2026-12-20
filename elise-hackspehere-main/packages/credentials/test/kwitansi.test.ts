import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amountCommitment, FEE_TYPE, nimHash } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import {
  decodeKwitansi,
  encodeKwitansi,
  type FundReads,
  type KwitansiPackage,
  kwitansiKey,
  type LedgerReads,
  type PaymentFields,
  paymentReceipt,
  refundReceiptOf,
  verifyKwitansi,
} from '../src/index.ts'

const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const ZERO = h(0)
const payment: PaymentFields = {
  program: 'KSA/S1-INFORMATIKA',
  nim: '2305110002',
  semester: 20251,
  payer: 'MAHASISWA',
  feeType: 'UKT',
  amount: 4_800_000,
  paidAt: 1_763_000_000,
  ref: h(7),
}
const pkg: KwitansiPackage = { t: 'kwitansi', v: 1, kind: 'pembayaran', payment, name: 'Siti Rahmawati' }
const RECEIPT = paymentReceipt(payment)
const noRefund = { state: 0, refundReceipt: ZERO, amountHash: ZERO, receivedHash: ZERO, recordedAt: 0, confirmedAt: 0 }

/** A ledger with exactly one receipt on it: any other key reads as empty, as the contract would answer. */
function ledger(p: KwitansiPackage, entry: Partial<LedgerReads['entry']> = {}, refund = noRefund): LedgerReads {
  const known = kwitansiKey(p) === RECEIPT
  return {
    entry: known
      ? { programId: h(1), feeType: FEE_TYPE.UKT, bankAt: 100, campusAt: 200, ...entry }
      : { programId: ZERO, feeType: 0, bankAt: 0, campusAt: 0 },
    refund: known ? refund : noRefund,
  }
}
const statuses = (r: ReturnType<typeof verifyKwitansi>) => Object.fromEntries(r.checks.map(c => [c.id, c.status]))

test('round trip through the URL fragment; incomplete packages are refused', () => {
  const link = `http://v/kwitansi/#${encodeKwitansi(pkg)}`
  assert.deepEqual(decodeKwitansi(link), pkg)
  assert.throws(() => decodeKwitansi(encodeKwitansi({ ...pkg, payment: { ...payment, ref: '0x12' as Hex } })), /tidak lengkap/)
  assert.throws(() => decodeKwitansi(encodeKwitansi({ ...pkg, payment: { ...payment, feeType: 'SPP' as never } })), /tidak lengkap/)
  assert.throws(() => decodeKwitansi('bukan-kwitansi'), /Bukan kwitansi/)
})

test('valid: paid to the bank and booked by the campus', () => {
  const r = verifyKwitansi(pkg, ledger(pkg))
  assert.equal(r.outcome, 'valid')
  assert.equal(r.genuine, true)
  assert.equal(r.key, RECEIPT)
  assert.deepEqual(statuses(r), { bank: 'ok', feeType: 'ok', campus: 'ok' })
  assert.equal(r.checks.find(c => c.id === 'campus')?.at, 200)
})

test('tampered amount or fee type: the recomputed receipt is not on-chain', () => {
  for (const altered of [
    { ...pkg, payment: { ...payment, amount: 2_400_000 } },
    { ...pkg, payment: { ...payment, feeType: 'WISUDA' as const } },
    { ...pkg, payment: { ...payment, nim: '2305110001' } },
  ]) {
    const r = verifyKwitansi(altered, ledger(altered))
    assert.equal(r.outcome, 'unknown')
    assert.equal(r.genuine, false)
    assert.deepEqual(statuses(r), { bank: 'fail' })
  }
  // the name is printed, not hashed: changing it alone does not break the proof
  assert.equal(verifyKwitansi({ ...pkg, name: 'Orang Lain' }, ledger(pkg)).outcome, 'valid')
})

test('unbooked: the bank has it, the campus never booked it (the hidden-payment signal)', () => {
  const r = verifyKwitansi(pkg, ledger(pkg, { campusAt: 0 }))
  assert.equal(r.outcome, 'unbooked')
  assert.equal(r.genuine, true)
  assert.equal(statuses(r).campus, 'warn')
  assert.match(r.checks.find(c => c.id === 'campus')?.detail ?? '', /Belum dibukukan kampus/)
})

test('a refunded payment the campus never booked is not a hidden payment', () => {
  const refunded = { state: 2, refundReceipt: h(3), amountHash: h(4), receivedHash: h(4), recordedAt: 300, confirmedAt: 400 }
  const r = verifyKwitansi(pkg, ledger(pkg, { campusAt: 0 }, refunded))
  assert.equal(r.outcome, 'valid')
  assert.match(r.checks.find(c => c.id === 'campus')?.detail ?? '', /dikembalikan lewat refund/)
})

test('refund kwitansi: refund receipt and amount commitment must match; pending until the student confirms', () => {
  const refund = { amount: 4_800_000, at: 1_763_100_000, ref: h(9), salt: h(11) }
  const r: KwitansiPackage = { t: 'kwitansi', v: 1, kind: 'refund', payment, refund }
  const onChain = {
    state: 1,
    refundReceipt: refundReceiptOf(payment, refund),
    amountHash: amountCommitment(refund.amount, refund.salt),
    receivedHash: ZERO,
    recordedAt: 300,
    confirmedAt: 0,
  }
  assert.equal(verifyKwitansi(r, ledger(r, {}, onChain)).outcome, 'pending')
  assert.equal(
    verifyKwitansi(r, ledger(r, {}, { ...onChain, state: 2, receivedHash: onChain.amountHash, confirmedAt: 400 })).outcome,
    'valid',
  )
  assert.equal(verifyKwitansi(r, ledger(r, {}, { ...onChain, state: 3, confirmedAt: 400 })).outcome, 'disputed')
  const inflated: KwitansiPackage = { ...r, refund: { ...refund, amount: 5_000_000 } }
  const bad = verifyKwitansi(inflated, ledger(inflated, {}, onChain))
  assert.equal(bad.outcome, 'unknown')
  assert.equal(statuses(bad).refund, 'fail')
})

test('fund receipt: NIM hash, fund name and amount commitment; acknowledged, disputed, or tampered', () => {
  const fund = {
    fundId: h(21),
    fundName: 'KIP Kuliah 2025',
    funder: 'Puslapdik',
    semesterId: 20251,
    nim: '2305110002',
    nimSalt: h(5),
    amount: 950_000,
    salt: h(6),
  }
  const p: KwitansiPackage = { t: 'kwitansi', v: 1, kind: 'dana', fund }
  assert.equal(kwitansiKey(p), nimHash(fund.nim, fund.nimSalt))
  const reads = (state: number, over: Partial<typeof fund> = {}): FundReads => {
    const real = kwitansiKey({ ...p, fund: { ...fund, ...over } }) === kwitansiKey(p)
    return {
      disbursement: {
        state: real ? state : 0,
        programId: h(1),
        amountHash: amountCommitment(fund.amount, fund.salt),
        receivedHash: ZERO,
        settledAt: 500,
        acknowledgedAt: 600,
      },
      nameHash: keccak256(toHex(fund.fundName)),
    }
  }
  assert.equal(verifyKwitansi(p, reads(3)).outcome, 'valid')
  assert.equal(verifyKwitansi(p, reads(4)).outcome, 'disputed')
  assert.equal(verifyKwitansi(p, reads(2)).outcome, 'pending')
  assert.equal(verifyKwitansi({ ...p, fund: { ...fund, amount: 1_950_000 } }, reads(3)).outcome, 'unknown')
  assert.equal(verifyKwitansi({ ...p, fund: { ...fund, fundName: 'Beasiswa Lain' } }, reads(3)).outcome, 'unknown')
  const other = { nim: '2305110003' }
  assert.equal(verifyKwitansi({ ...p, fund: { ...fund, ...other } }, reads(3, other)).outcome, 'unknown')
})

test('English check details', () => {
  const r = verifyKwitansi(pkg, ledger(pkg, { campusAt: 0 }), 'en')
  assert.match(r.checks.find(c => c.id === 'campus')?.detail ?? '', /^Not booked by the campus/)
  assert.match(r.checks.find(c => c.id === 'bank')?.detail ?? '', /^Paid: the partner bank recorded this payment/)
})

test('anchored proof: same record at the anchored block is verified; a newer one waits; a contradiction is invalid', () => {
  const live = ledger(pkg)
  const at = (r: LedgerReads) => ({ state: 'proven' as const, blockNumber: 12n, ...r })
  let r = verifyKwitansi(pkg, { ...live, anchored: at(live) }, 'en')
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, false)
  assert.equal(statuses(r).anchored, 'ok')

  // booked by the campus after the anchor: the anchored block shows it unbooked; valid now, awaiting the anchor
  r = verifyKwitansi(pkg, { ...live, anchored: at(ledger(pkg, { campusAt: 0 })) }, 'en')
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, true)
  assert.equal(statuses(r).anchored, 'warn')

  // paid after the anchor
  r = verifyKwitansi(
    pkg,
    { ...live, anchored: at({ entry: { programId: ZERO, feeType: 0, bankAt: 0, campusAt: 0 }, refund: noRefund }) },
    'en',
  )
  assert.equal(r.provisional, true)
  assert.match(r.checks.find(c => c.id === 'anchored')!.detail, /after the latest anchor/)

  // the RPC changed a write-once field, or hides a refund the anchored block holds
  const refunded = { ...noRefund, state: 1, refundReceipt: h(9), amountHash: h(10), recordedAt: 300 }
  for (const proven of [ledger(pkg, { bankAt: 99 }), ledger(pkg, {}, refunded)]) {
    r = verifyKwitansi(pkg, { ...live, anchored: at(proven) })
    assert.equal(r.outcome, 'invalid')
    assert.equal(r.genuine, false)
    assert.equal(statuses(r).anchored, 'fail')
  }
  // a refund recorded at the anchor and confirmed since: states only move forward
  const confirmed = { ...refunded, state: 2, receivedHash: h(10), confirmedAt: 400 }
  r = verifyKwitansi(pkg, { ...ledger(pkg, {}, confirmed), anchored: at(ledger(pkg, {}, refunded)) })
  assert.notEqual(r.outcome, 'invalid')
  r = verifyKwitansi(pkg, { ...ledger(pkg, {}, refunded), anchored: at(ledger(pkg, {}, confirmed)) })
  assert.equal(r.outcome, 'invalid')

  // an altered kwitansi reads nothing live and nothing anchored: unknown, no anchored check
  const bad: KwitansiPackage = { ...pkg, payment: { ...payment, amount: 1 } }
  r = verifyKwitansi(bad, { ...ledger(bad), anchored: at(ledger(bad)) })
  assert.equal(r.outcome, 'unknown')
  assert.equal(statuses(r).anchored, undefined)
})

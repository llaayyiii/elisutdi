import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hex } from 'viem'
import { academicYearOf, doubleCharged, fundMemo, parsePairs, tariffFlag } from '../src/index.ts'

const r = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex

test('academic year from the semester code', () => {
  assert.equal(academicYearOf(20251), 2025)
  assert.equal(academicYearOf(20242), 2024)
})

test('tariff: equal passes, different or unpublished is flagged', () => {
  const key = { academicYear: 2025, feeType: 'UKT', golongan: 3 }
  assert.equal(tariffFlag(4_800_000, { found: true, amount: 4_800_000n, effectiveFrom: 1n }, key), null)
  const over = tariffFlag(5_500_000, { found: true, amount: 4_800_000n, effectiveFrom: 1n }, key)
  assert.equal(over?.kind, 'TARIF_TIDAK_SESUAI')
  assert.equal(over?.detail.tariff, 4_800_000)
  assert.equal(over?.detail.charged, 5_500_000)
  assert.equal(tariffFlag(1, { found: false, amount: 0n, effectiveFrom: 0n }, key)?.kind, 'TARIF_BELUM_TERBIT')
})

test('double charge: same fee, student and semester, not refunded', () => {
  const base = { program: 'P', nim: '1', semester: 20251, feeType: 'UKT', refunded: false }
  const own = { ...base, receipt: r(1), payer: 'MAHASISWA' }
  const kip = { ...base, receipt: r(2), payer: 'KIP' }
  assert.deepEqual(doubleCharged(own, [own]), [])
  assert.equal(doubleCharged(kip, [own, kip]).length, 2)
  assert.deepEqual(doubleCharged(kip, [{ ...own, refunded: true }, kip]), [])
  assert.deepEqual(doubleCharged(kip, [{ ...own, semester: 20242 }, kip]), [])
  assert.deepEqual(doubleCharged(kip, [{ ...own, feeType: 'WISUDA' }, kip]), [])
})

test('fund memo and env pairs', () => {
  assert.deepEqual(fundMemo({ fundId: r(1), semesterId: 20251, nimHash: r(2) }), { fundId: r(1), semesterId: 20251, nimHash: r(2) })
  assert.equal(fundMemo({ fundId: r(1), semesterId: 0, nimHash: r(2) }), null)
  assert.equal(fundMemo({ fundId: '0x12', semesterId: 20251, nimHash: r(2) }), null)
  assert.equal(fundMemo(null), null)
  assert.deepEqual(parsePairs('KSA/S1-INFORMATIKA=http://a:1/x?y=z, KSB=http://b'), {
    'KSA/S1-INFORMATIKA': 'http://a:1/x?y=z',
    KSB: 'http://b',
  })
})

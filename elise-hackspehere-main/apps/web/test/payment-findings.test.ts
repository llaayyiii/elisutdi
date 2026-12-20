import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countFinding, type FindingInput, findingsOf } from '../lib/payment-findings.ts'

const row = (over: Partial<FindingInput>): FindingInput => ({ state: 'COCOK', doubleCharged: false, flags: [], refunded: false, ...over })

test('a refunded double charge is both a double charge and a refund', () => {
  const refunded = row({ flags: [{ kind: 'BAYAR_GANDA' }], refunded: true })
  const other = row({ flags: [{ kind: 'BAYAR_GANDA' }] })
  assert.deepEqual(findingsOf(refunded), ['BAYAR_GANDA', 'REFUND'])
  const rows = [refunded, other, row({}), row({ state: 'TIDAK DICATAT KAMPUS' })]
  assert.equal(countFinding(rows, 'BAYAR_GANDA'), 2)
  assert.equal(countFinding(rows, 'REFUND'), 1)
  assert.equal(countFinding(rows, 'TIDAK_DIBUKUKAN'), 1)
  assert.equal(countFinding(rows, 'BERSIH'), 1)
})

test('an open double charge without the bank flag still counts; tariff flags are their own finding', () => {
  assert.deepEqual(findingsOf(row({ doubleCharged: true })), ['BAYAR_GANDA'])
  assert.deepEqual(findingsOf(row({ flags: [{ kind: 'TARIF_TIDAK_SESUAI' }] })), ['TARIF'])
  assert.deepEqual(findingsOf(row({ state: 'TANPA KONFIRMASI BANK' })), ['TANPA_BANK'])
})

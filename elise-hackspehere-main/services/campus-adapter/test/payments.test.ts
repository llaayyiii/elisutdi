import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { type ConsortiumDeployment, programIdOf } from '@elise/chain'
import { type PaymentRecord, receiptHash } from '@elise/hashing'
import type { Hex } from 'viem'
import { createPayments } from '../src/payments.ts'

const PROGRAM = 'KSA/S1-INFORMATIKA'
const SECRET = 'rahasia-notifikasi'
const ZERO = `0x${'00'.repeat(20)}` as Hex
const dep = { chainId: 31337, payments: ZERO, programCodes: [PROGRAM] } as unknown as ConsortiumDeployment
// autoBook off: these checks never reach the chain
const payments = createPayments({
  campusKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  programCode: PROGRAM,
  rpcUrl: 'http://127.0.0.1:1',
  chainId: 31337,
  deployment: dep,
  dataDir: ':memory:',
  bankCallbackSecret: SECRET,
  autoBook: false,
})
const record: PaymentRecord = {
  programId: programIdOf(PROGRAM),
  nim: '2305110001',
  semester: 20251,
  payer: 'MAHASISWA',
  feeType: 'UKT',
  amount: 4_800_000,
  paidAt: 1_760_000_000,
  ref: `0x${'ab'.repeat(32)}`,
}
const sign = (body: string) => `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`
const status = (p: Promise<unknown>) =>
  p.then(
    () => 200,
    (e: { status?: number }) => e.status,
  )

test('bank notice: signature, receipt hash and program are checked before anything is kept', async () => {
  const good = JSON.stringify({ receipt: receiptHash(record), record, golongan: 3 })
  assert.equal(await status(payments.notify(good, 'sha256=00')), 401)
  assert.equal(await status(payments.notify(good, undefined)), 401)
  const tampered = JSON.stringify({ receipt: receiptHash(record), record: { ...record, amount: 4_000_000 } })
  assert.equal(await status(payments.notify(tampered, sign(tampered))), 400)
  const other = { ...record, programId: programIdOf('KSB/S1-SISTEM-INFORMASI') }
  const foreign = JSON.stringify({ receipt: receiptHash(other), record: other })
  assert.equal(await status(payments.notify(foreign, sign(foreign))), 403)
  const kept = (await payments.notify(good, sign(good))) as { state: string; nim: string; golongan: number }
  assert.deepEqual([kept.state, kept.nim, kept.golongan], ['received', '2305110001', 3])
  await assert.rejects(payments.book(`0x${'cd'.repeat(32)}`), /tidak ada di buku/)
})

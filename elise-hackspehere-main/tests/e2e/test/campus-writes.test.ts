// One campus key, many writers: a campus-adapter sends reports (commitRoot), diplomas (DiplomaSBT.mint) and payment
// bookings (PaymentLedger.book) from separate modules with the same key. Fired at the same time, every write must land:
// the process sends them one after another, so no two pick the same nonce. The adapter reaches the chain through a
// proxy that delays every RPC call, which widens the window in which two unserialized senders would read the same
// pending nonce.

import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createApp as campusApp } from '@elise/campus-adapter'
import { type Connection, type ConsortiumDeployment, connect, paymentLedgerAbi, programIdOf } from '@elise/chain'
import { type PaymentRecord, receiptHash } from '@elise/hashing'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { PREVIOUS_SEMESTER, SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  ATTESTER_AUDIENCE,
  addr,
  campusAudience,
  cleanup,
  deployConsortium,
  grant,
  http,
  KEYS,
  KSA,
  listen,
  onCleanup,
  startAnvil,
} from '../src/harness.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa' }
const SECRET = { campus: 'rahasia-layanan-kampus-a-antrean-0001', attester: 'rahasia-layanan-pddikti-antrean-0003' }
const CALLBACK = 'rahasia-notifikasi-bank-kampus-a'
const NIM = '2305110002'
const BOOKINGS = 6
const RPC_DELAY_MS = 25

let conn: Connection
let dep: ConsortiumDeployment
const url = { siakad: '', feeder: '', campus: '', attester: '' }

before(
  async () => {
    const chain = await startAnvil()
    dep = deployConsortium(chain.rpcUrl, chain.chainId)
    conn = connect(chain.rpcUrl, chain.chainId)
    const tmp = mkdtempSync(join(tmpdir(), 'elise-e2e-antrean-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    const slowRpc = await listen({
      fetch: async (req: Request) => {
        const body = await req.text()
        await new Promise(r => setTimeout(r, RPC_DELAY_MS))
        const res = await fetch(chain.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
        return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } })
      },
    })
    const rpc = { rpcUrl: slowRpc, chainId: chain.chainId, deployment: dep, rpcPollMs: 50 }
    url.siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    url.feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    url.campus = await listen(
      own(
        campusApp({
          ...rpc,
          campusKey: KEYS.campusA,
          programCode: KSA,
          siakadUrl: url.siakad,
          feederUrl: url.feeder,
          feederPassword: PW[KSA],
          dataDir: join(tmp, 'campus-a'),
          auth: { secret: SECRET.campus },
          bankCallbackSecret: CALLBACK,
        }),
      ).app,
    )
    url.attester = await listen(
      own(
        attesterApp({
          ...rpc,
          authorityKey: KEYS.pddikti,
          feederUrl: url.feeder,
          feederPassword: PW.PDDIKTI,
          dataDir: join(tmp, 'attester'),
          auth: { secret: SECRET.attester },
        }),
      ).app,
    )
    grant(url.campus, SECRET.campus, { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
    grant(url.attester, SECRET.attester, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
  },
  { timeout: 300_000 },
)

after(cleanup)

/** A bank notice as bank-gateway sends it: a fresh receipt, HMAC-signed. */
function notice(i: number) {
  const record: PaymentRecord = {
    programId: programIdOf(KSA),
    nim: `23051100${10 + i}`,
    semester: SEMESTER,
    payer: 'MAHASISWA',
    feeType: 'UKT',
    amount: 4_800_000,
    paidAt: Math.floor(Date.now() / 1000),
    ref: `0x${randomBytes(32).toString('hex')}`,
  }
  const body = JSON.stringify({ receipt: receiptHash(record), record, golongan: 3 })
  return { receipt: receiptHash(record), body, signature: `sha256=${createHmac('sha256', CALLBACK).update(body).digest('hex')}` }
}

test('report, diploma and payment bookings fired together all land with the one campus key', { timeout: 120_000 }, async () => {
  // a graduate of the previous semester, so the diploma needs only that semester agreed
  const grad = await http('POST', `${url.siakad}/graduations`, { program: KSA, semester: PREVIOUS_SEMESTER, nim: NIM })
  assert.equal(grad.status, 201, JSON.stringify(grad.body))
  assert.equal((await http('POST', `${url.campus}/reports`, { semester: PREVIOUS_SEMESTER })).status, 201)
  assert.equal((await http('POST', `${url.attester}/process`)).status, 200)
  assert.equal((await http('POST', `${url.campus}/reveal`)).status, 200)
  assert.equal((await http('GET', `${url.campus}/status/${PREVIOUS_SEMESTER}`)).body.status, 'SELARAS')

  const campus = addr(KEYS.campusA)
  const nonceBefore = await conn.client.getTransactionCount({ address: campus })
  const notices = Array.from({ length: BOOKINGS }, (_, i) => notice(i))
  const holder = privateKeyToAccount(generatePrivateKey()).address
  const [report, diploma, ...booked] = await Promise.all([
    http('POST', `${url.campus}/reports`, { semester: SEMESTER }),
    http('POST', `${url.campus}/diplomas`, { nim: NIM, holder }),
    ...notices.map(n =>
      fetch(`${url.campus}/payments/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-elise-signature': n.signature },
        body: n.body,
      }).then(async r => ({ status: r.status, body: (await r.json()) as any })),
    ),
  ])

  assert.equal(report.status, 201, JSON.stringify(report.body))
  assert.equal(diploma.status, 201, JSON.stringify(diploma.body))
  assert.equal(diploma.body.tokenId, 1)
  for (const b of booked) {
    assert.equal(b.status, 200, JSON.stringify(b.body))
    assert.equal(b.body.state, 'booked', JSON.stringify(b.body))
  }

  // one transaction each, consecutive nonces, all mined successfully
  assert.equal(await conn.client.getTransactionCount({ address: campus }), nonceBefore + 2 + BOOKINGS)
  const txs = [report.body.commitTx, diploma.body.mintTx, ...booked.map(b => b.body.tx)] as Hex[]
  const receipts = await Promise.all(txs.map(hash => conn.client.getTransactionReceipt({ hash })))
  assert.ok(receipts.every(r => r.status === 'success'))
  for (const n of notices) {
    const e = await conn.client.readContract({
      address: dep.payments,
      abi: paymentLedgerAbi,
      functionName: 'entry',
      args: [programIdOf(KSA), n.receipt],
    })
    assert.ok(e.campusAt > 0n)
  }
  assert.equal((await http('GET', `${url.campus}/status/${SEMESTER}`)).body.round.issuerSeal !== `0x${'00'.repeat(32)}`, true)
})

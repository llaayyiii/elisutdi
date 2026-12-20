// Payments and education funds across real services on a real chain:
// mock core bank → bank-gateway (BANK key) → PaymentLedger, campus-adapter booking with the campus key, refunds the
// student confirms, tariff checks against FeeSchedule, and kip-service (FUNDER key) deciding KIP Kuliah eligibility
// from the agreed report it reads through Neo Feeder, authorizing, re-checking, paying and tracking acknowledgements.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createApp as gatewayApp } from '@elise/bank-gateway'
import { createApp as campusApp } from '@elise/campus-adapter'
import {
  type Connection,
  type ConsortiumDeployment,
  chainFor,
  educationFundAbi,
  feeScheduleAbi,
  paymentLedgerAbi,
  programIdOf,
  send,
} from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { amountCommitment, FEE_TYPE, type FeeType, nimHash, type Payer, receiptHash } from '@elise/hashing'
import { ACKNOWLEDGE_TYPES, CONFIRM_REFUND_TYPES, fundDomain, paymentLedgerDomain } from '@elise/hashing/typed-data'
import { createApp as kipApp, REASONS } from '@elise/kip-service'
import { consortiumVars, devKey, forgeDeploy, removeDeploymentFiles } from '@elise/local'
import { createApp as bankApp } from '@elise/mock-bank'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import {
  createPublicClient,
  type Hex,
  keccak256,
  type PrivateKeyAccount,
  type PublicClient,
  parseSignature,
  toHex,
  http as viemHttp,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  ATTESTER_AUDIENCE,
  addr,
  BANK_GATEWAY_AUDIENCE,
  campusAudience,
  cleanup,
  grant,
  grantedToken,
  http,
  KEYS,
  KIP_AUDIENCE,
  KSA,
  KSB,
  listen,
  onCleanup,
  serviceToken,
  startAnvil,
} from '../src/harness.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', PUSLAPDIK: 'rahasia-puslapdik', [KSA]: 'rahasia-ksa', [KSB]: 'rahasia-ksb' }
const SECRET = {
  [KSA]: 'rahasia-layanan-kampus-a-pembayaran-0001',
  [KSB]: 'rahasia-layanan-kampus-b-pembayaran-0002',
  PDDIKTI: 'rahasia-layanan-pddikti-pembayaran-0003',
  GATEWAY: 'rahasia-layanan-bank-gateway-pembayaran-04',
  KIP: 'rahasia-layanan-kip-service-pembayaran-0005',
}
const CALLBACK = { [KSA]: 'rahasia-notifikasi-bank-kampus-a', [KSB]: 'rahasia-notifikasi-bank-kampus-b' }
const BANK_CLIENT = { gateway: 'kunci-bank-untuk-gateway', puslapdik: 'kunci-bank-untuk-puslapdik' }
const adminOf = (program: string) => ({ sub: `admin.${program}`, role: 'admin' as const, program, aud: campusAudience(program) })

const FUNDER_KEY = devKey(7) // Puslapdik's FUNDER key
const relayer = privateKeyToAccount(devKey(9)) // pays gas for student signatures (identity-relayer stand-in)
const wallet = (i: number) => privateKeyToAccount(devKey(17 + i)) // student wallets: they only sign
const STUDENT = { a1: '2305110001', a2: '2305110002', a3: '2305110003', b1: '2307120001', b2: '2307120002', fictitious: '2399999999' }
const W = { a1: wallet(0), a2: wallet(1), a3: wallet(2), b2: wallet(3), fictitious: wallet(4) }
const UKT = { golongan3: 4_800_000, golongan1: 2_400_000, ksb: 6_200_000 }
const ALLOWANCE = 950_000

let conn: Connection
let dep: ConsortiumDeployment
const url = { siakad: '', feeder: '', campusA: '', campusB: '', attester: '', bank: '', gateway: '', kip: '' }
let fundId: Hex

type BankSettlement = {
  id: number
  program: string
  nim: string
  semester: number
  payer: Payer
  feeType: FeeType
  amount: number
  at: number
  ref: Hex
}
const receiptOf = (s: BankSettlement) =>
  receiptHash({
    programId: programIdOf(s.program),
    nim: s.nim,
    semester: s.semester,
    payer: s.payer,
    feeType: s.feeType,
    amount: s.amount,
    paidAt: s.at,
    ref: s.ref,
  })

/** JSON request; URLs of bank-gateway and kip-service carry a granted service token (see grant() below). */
async function req<T = any>(
  method: string,
  target: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: T }> {
  const token = grantedToken(target)
  const res = await fetch(target, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as T }
}
const ok = <T>(r: { status: number; body: T }, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.body))
  return r.body
}

const payUkt = async (program: string, nim: string, amount: number, golongan = 3) =>
  ok(
    await req<BankSettlement>('POST', `${url.bank}/va/payments`, { program, nim, semester: SEMESTER, amount, golongan, feeType: 'UKT' }),
    201,
  )
const kipPaysUkt = async (program: string, nim: string, ukt: number) =>
  ok(
    await req<{ payment: BankSettlement }>(
      'POST',
      `${url.bank}/payouts`,
      { program, nim, semester: SEMESTER, ukt, golongan: 3 },
      { 'x-api-key': BANK_CLIENT.puslapdik },
    ),
    201,
  ).payment
const sync = async () => ok(await req('POST', `${url.gateway}/sync`))
const entry = (program: string, receipt: Hex) =>
  conn.client.readContract({ address: dep.payments, abi: paymentLedgerAbi, functionName: 'entry', args: [programIdOf(program), receipt] })
const ledgerRow = async (campus: string, receipt: Hex) =>
  (ok(await http('GET', `${campus}/payments`)) as { receipt: Hex }[]).find(r => r.receipt === receipt) as any
const flagsOf = async (receipt: Hex) =>
  ok(await req<{ receipt: Hex; kind: string; detail: any }[]>('GET', `${url.gateway}/flags`)).filter(f => f.receipt === receipt)
const statement = async (nim: string) =>
  ok(await req<{ kind: string; ref: Hex; booked: number; credited: number }[]>('GET', `${url.bank}/accounts/students/${nim}/statement`))

const vrs = (signature: Hex) => {
  const { r, s, v, yParity } = parseSignature(signature)
  return [Number(v ?? BigInt(yParity + 27)), r, s] as const
}

/** The refund recipient signs the commitment of what arrived (their wallet), relayed by anyone. */
async function signConfirmRefund(student: PrivateKeyAccount, programId: Hex, receipt: Hex, refundReceipt: Hex, receivedHash: Hex) {
  const sig = await student.signTypedData({
    domain: paymentLedgerDomain(conn.chain.id, dep.payments),
    types: CONFIRM_REFUND_TYPES,
    primaryType: 'ConfirmRefund',
    message: { programId, receipt, refundReceipt, receivedHash },
  })
  const [v, r, s] = vrs(sig)
  await send(conn, relayer, {
    address: dep.payments,
    abi: paymentLedgerAbi,
    functionName: 'confirmRefund',
    args: [programId, receipt, receivedHash, v, r, s],
  })
}

async function signAcknowledge(student: PrivateKeyAccount, nim: string) {
  const d = ok(await req('GET', `${url.kip}/disbursements/${fundId}/${SEMESTER}/${nim}`))
  const allowance = (await statement(nim)).filter(c => c.kind === 'TRANSFER').at(-1)
  assert.ok(allowance, 'living allowance credited')
  const receivedHash = amountCommitment(allowance.credited, d.salt)
  const sig = await student.signTypedData({
    domain: fundDomain(conn.chain.id, dep.fund),
    types: ACKNOWLEDGE_TYPES,
    primaryType: 'Acknowledge',
    message: { fundId, semesterId: SEMESTER, nimHash: d.nimHash, receivedHash },
  })
  const [v, r, s] = vrs(sig)
  await send(conn, relayer, {
    address: dep.fund,
    abi: educationFundAbi,
    functionName: 'acknowledge',
    args: [fundId, SEMESTER, d.nimHash, receivedHash, v, r, s],
  })
  return { received: allowance.credited, committed: d.amount }
}

/** Campus reports, PDDikti attests, campus reveals → SELARAS. */
async function agree(campus: string) {
  ok(await http('POST', `${campus}/reports`, { semester: SEMESTER }), 201)
  ok(await http('POST', `${url.attester}/process`))
  ok(await http('POST', `${campus}/reveal`))
  assert.equal(ok(await http('GET', `${campus}/status/${SEMESTER}`)).status, 'SELARAS')
}

/** A grade changes in SIAKAD and the campus reports the revision; the program is SELISIH until PDDikti re-attests. */
async function revise(campus: string, program: string, nim: string, courseCode: string, score: number) {
  ok(await req('POST', `${url.siakad}/grades`, { program, semester: SEMESTER, nim, courseCode, score }))
  ok(await http('POST', `${campus}/reports`, { semester: SEMESTER, reason: `Koreksi nilai ${courseCode} ${nim}` }), 201)
  assert.equal(ok(await http('GET', `${campus}/status/${SEMESTER}`)).status, 'SELISIH')
}

const batchItem = (batch: { items: { nim: string }[] }, nim: string) => batch.items.find(i => i.nim === nim) as any

before(
  async () => {
    const chain = await startAnvil()
    // the standard consortium plus Puslapdik as FUNDER of EducationFund
    onCleanup(() => removeDeploymentFiles('consortium', chain.chainId))
    dep = readConsortium(forgeDeploy('consortium', chain.rpcUrl, chain.chainId, { ...consortiumVars(), FUNDERS: addr(FUNDER_KEY) }))
    const c = chainFor(chain.chainId, chain.rpcUrl)
    conn = { chain: c, client: createPublicClient({ chain: c, transport: viemHttp(chain.rpcUrl), pollingInterval: 50 }) as PublicClient }

    const tmp = mkdtempSync(join(tmpdir(), 'elise-e2e-pay-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    const rpc = { rpcUrl: chain.rpcUrl, chainId: chain.chainId, deployment: dep, rpcPollMs: 50 }

    url.siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    url.feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const campus = { ...rpc, siakadUrl: url.siakad, feederUrl: url.feeder }
    url.campusA = await listen(
      own(
        campusApp({
          ...campus,
          campusKey: KEYS.campusA,
          programCode: KSA,
          feederPassword: PW[KSA],
          dataDir: join(tmp, 'campus-a'),
          auth: { secret: SECRET[KSA] },
          bankCallbackSecret: CALLBACK[KSA],
        }),
      ).app,
    )
    // campus B receives the bank's notices but leaves booking to staff, who never do it
    url.campusB = await listen(
      own(
        campusApp({
          ...campus,
          campusKey: KEYS.campusB,
          programCode: KSB,
          feederPassword: PW[KSB],
          dataDir: join(tmp, 'campus-b'),
          auth: { secret: SECRET[KSB] },
          bankCallbackSecret: CALLBACK[KSB],
          autoBook: false,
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
          auth: { secret: SECRET.PDDIKTI },
        }),
      ).app,
    )
    const bank = own(bankApp({ dbPath: join(tmp, 'bank.db'), clients: BANK_CLIENT, allowTestHooks: true }))
    url.bank = await listen(bank.app)
    url.gateway = await listen(
      own(
        gatewayApp({
          ...rpc,
          bankKey: KEYS.bank,
          bankUrl: url.bank,
          bankApiKey: BANK_CLIENT.gateway,
          dataDir: join(tmp, 'bank-gateway'),
          auth: { secret: SECRET.GATEWAY },
          campuses: { [KSA]: { url: url.campusA, secret: CALLBACK[KSA] }, [KSB]: { url: url.campusB, secret: CALLBACK[KSB] } },
        }),
      ).app,
    )
    bank.bank.setWebhook(`${url.gateway}/bank/events`)
    url.kip = await listen(
      own(
        kipApp({
          ...rpc,
          funderKey: FUNDER_KEY,
          feederUrl: url.feeder,
          feederUsername: 'PUSLAPDIK',
          feederPassword: PW.PUSLAPDIK,
          bankUrl: url.bank,
          bankApiKey: BANK_CLIENT.puslapdik,
          dataDir: join(tmp, 'kip'),
          auth: { secret: SECRET.KIP },
        }),
      ).app,
    )
    grant(url.campusA, SECRET[KSA], adminOf(KSA))
    grant(url.campusB, SECRET[KSB], adminOf(KSB))
    grant(url.attester, SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    grant(url.gateway, SECRET.GATEWAY, { sub: 'lldikti', role: 'pemerintah', aud: BANK_GATEWAY_AUDIENCE })
    grant(url.kip, SECRET.KIP, { sub: 'puslapdik', role: 'pemerintah', aud: KIP_AUDIENCE })

    // campus A publishes its official UKT tariffs for 2025/2026 with its own key
    const campusA = privateKeyToAccount(KEYS.campusA)
    const from = (await conn.client.getBlock()).timestamp
    for (const [golongan, amount] of [
      [3, UKT.golongan3],
      [1, UKT.golongan1],
    ] as const) {
      await send(conn, campusA, {
        address: dep.fees,
        abi: feeScheduleAbi,
        functionName: 'publish',
        args: [programIdOf(KSA), 2025, FEE_TYPE.UKT, golongan, BigInt(amount), from, keccak256(toHex(''))],
      })
    }
  },
  { timeout: 300_000 },
)

after(cleanup)

test('a. student pays UKT → bank settles, campus books with its own key; both sides carry the fee type', async () => {
  const paid = await payUkt(KSA, STUDENT.a1, UKT.golongan3)
  assert.match(paid.ref, /^0x[0-9a-f]{64}$/) // the payer's copy of the ref
  const receipt = receiptOf(paid)
  await sync()
  const e = await entry(KSA, receipt)
  assert.ok(e.bankAt > 0n && e.campusAt > 0n)
  assert.equal(e.feeType, FEE_TYPE.UKT)
  assert.equal(e.programId, programIdOf(KSA))

  const row = await ledgerRow(url.campusA, receipt)
  assert.equal(row.state, 'COCOK')
  assert.equal(row.feeType, 'UKT')
  assert.deepEqual(
    [row.record.nim, row.record.payer, row.record.amount, row.record.bookState],
    [STUDENT.a1, 'MAHASISWA', UKT.golongan3, 'booked'],
  )
  const settled = ok(await req<any[]>('GET', `${url.gateway}/settlements?nim=${STUDENT.a1}`)).find(s => s.receipt === receipt)
  assert.deepEqual([settled.state, settled.campus_state, settled.flags], ['settled', 'notified', []]) // amount equals the tariff
  assert.equal(settled.ref, undefined)

  // a notice that is not signed by the bank, or whose hash doesn't match its record, is refused
  const record = {
    programId: programIdOf(KSA),
    nim: STUDENT.a1,
    semester: SEMESTER,
    payer: 'MAHASISWA',
    feeType: 'UKT',
    amount: 1,
    paidAt: paid.at,
    ref: paid.ref,
  }
  assert.equal((await req('POST', `${url.campusA}/payments/notify`, { receipt, record }, { 'x-elise-signature': 'sha256=00' })).status, 401)
})

test('b. a payment the campus never books stays visible on the ledger', async () => {
  const paid = await payUkt(KSB, STUDENT.b1, UKT.ksb)
  const receipt = receiptOf(paid)
  await sync()
  await sync()
  const e = await entry(KSB, receipt)
  assert.ok(e.bankAt > 0n)
  assert.equal(e.campusAt, 0n)
  const row = await ledgerRow(url.campusB, receipt)
  assert.equal(row.state, 'TIDAK DICATAT KAMPUS')
  assert.equal(row.record.bookState, 'received') // the campus got the notice and the ref, and did nothing
  const settled = ok(await req<any[]>('GET', `${url.gateway}/settlements?nim=${STUDENT.b1}`)).find(s => s.receipt === receipt)
  assert.equal(settled.campus_state, 'notified')
})

test('c. KIP also pays the same UKT → double charge → refund; full refund REFUND_CONFIRMED, short refund REFUND_DISPUTED', async () => {
  const own = (
    ok(await req<any[]>('GET', `${url.gateway}/settlements?nim=${STUDENT.a1}`)).find(s => s.payer === 'MAHASISWA') as { receipt: Hex }
  ).receipt
  const kip = receiptOf(await kipPaysUkt(KSA, STUDENT.a1, UKT.golongan3))
  await sync()
  assert.deepEqual(
    (await flagsOf(kip)).map(f => f.kind),
    ['BAYAR_GANDA'],
  )
  assert.deepEqual(
    (await flagsOf(own)).map(f => f.kind),
    ['BAYAR_GANDA'],
  )
  assert.ok((await ledgerRow(url.campusA, kip)).doubleCharged)
  assert.ok((await ledgerRow(url.campusA, own)).doubleCharged)

  // the bank refunds the student's own payment; the salt goes to the student, the commitment on-chain
  const refund = ok(await req('POST', `${url.gateway}/refunds`, { receipt: own, recipient: W.a1.address }), 201)
  assert.equal(refund.onChain, 'REFUND_RECORDED')
  assert.equal(refund.amount, UKT.golongan3)
  assert.equal(refund.amountHash, amountCommitment(UKT.golongan3, refund.salt))
  const credit = (await statement(STUDENT.a1)).find(c => c.kind === 'REFUND')
  assert.equal(credit?.credited, UKT.golongan3)
  await signConfirmRefund(W.a1, programIdOf(KSA), own, refund.refundReceipt, amountCommitment(credit?.credited ?? 0, refund.salt))
  assert.equal(ok(await req('GET', `${url.gateway}/refunds/${own}`)).onChain, 'REFUND_CONFIRMED')
  const row = await ledgerRow(url.campusA, own)
  assert.equal(row.refund.state, 'REFUND_CONFIRMED')
  assert.ok(!(await ledgerRow(url.campusA, kip)).doubleCharged)

  // second student: the refund arrives 300k short somewhere along the way
  const own2 = receiptOf(await payUkt(KSA, STUDENT.a2, UKT.golongan3))
  await kipPaysUkt(KSA, STUDENT.a2, UKT.golongan3)
  await sync()
  assert.deepEqual(
    (await flagsOf(own2)).map(f => f.kind),
    ['BAYAR_GANDA'],
  )
  ok(await req('POST', `${url.bank}/__test/skim`, { nim: STUDENT.a2, amount: 300_000 }))
  const short = ok(await req('POST', `${url.gateway}/refunds`, { receipt: own2, recipient: W.a2.address }), 201)
  const credit2 = (await statement(STUDENT.a2)).find(c => c.kind === 'REFUND')
  assert.deepEqual([credit2?.booked, credit2?.credited], [UKT.golongan3, UKT.golongan3 - 300_000])
  await signConfirmRefund(W.a2, programIdOf(KSA), own2, short.refundReceipt, amountCommitment(credit2?.credited ?? 0, short.salt))
  assert.equal(ok(await req('GET', `${url.gateway}/refunds/${own2}`)).onChain, 'REFUND_DISPUTED')
  assert.equal((await ledgerRow(url.campusA, own2)).refund.state, 'REFUND_DISPUTED')
})

test('d. KIP batch: fictitious and SELISIH held, eligible authorized → paid → ACKNOWLEDGED; cut allowance → DISPUTED', async () => {
  await agree(url.campusA)
  await agree(url.campusB)
  await revise(url.campusB, KSB, STUDENT.b2, 'SI2201', 71)

  const fund = ok(await req('POST', `${url.kip}/funds`, { code: 'KIP-KULIAH-2025', name: 'KIP Kuliah 2025' }), 201)
  fundId = fund.fund_id
  assert.equal(fund.state, 'created')
  const students = [
    { nim: STUDENT.a2, wallet: W.a2.address, golongan: 1, allowance: ALLOWANCE },
    { nim: STUDENT.a3, wallet: W.a3.address, golongan: 1, allowance: ALLOWANCE },
    { nim: STUDENT.fictitious, wallet: W.fictitious.address, golongan: 1, allowance: ALLOWANCE },
    { nim: STUDENT.b2, wallet: W.b2.address, golongan: 1, allowance: ALLOWANCE },
  ]
  let batch = ok(await req('POST', `${url.kip}/batches`, { fundId, semester: SEMESTER, students }), 201)
  assert.deepEqual(
    batch.items.map((i: any) => [i.nim, i.result]),
    [
      [STUDENT.a2, 'LULUS'],
      [STUDENT.a3, 'LULUS'],
      [STUDENT.fictitious, 'DITAHAN'],
      [STUDENT.b2, 'DITAHAN'],
    ],
  )
  assert.equal(batchItem(batch, STUDENT.fictitious).reason, REASONS.notReported)
  assert.equal(batchItem(batch, STUDENT.b2).reason, REASONS.discrepancy(KSB))
  assert.equal(batchItem(batch, STUDENT.a2).program, KSA)

  batch = ok(await req('POST', `${url.kip}/batches/${batch.id}/authorize`))
  for (const nim of [STUDENT.a2, STUDENT.a3])
    assert.deepEqual([batchItem(batch, nim).state, batchItem(batch, nim).onChain], ['authorized', 'AUTHORIZED'])
  assert.equal(batchItem(batch, STUDENT.fictitious).onChain, null)

  ok(await req('POST', `${url.bank}/__test/skim`, { nim: STUDENT.a3, amount: 200_000 }))
  batch = ok(await req('POST', `${url.kip}/batches/${batch.id}/disburse`))
  assert.equal(batchItem(batch, STUDENT.a2).state, 'paid')
  await sync() // the gateway records the KIP UKT receipt, then settles the disbursement against it
  batch = ok(await req('GET', `${url.kip}/batches/${batch.id}`))
  for (const nim of [STUDENT.a2, STUDENT.a3]) {
    const i = batchItem(batch, nim)
    assert.deepEqual([i.onChain, i.acknowledgement], ['SETTLED', 'PENDING'])
    const e = await entry(KSA, i.receipt)
    assert.ok(e.bankAt > 0n && e.campusAt > 0n)
    assert.equal(e.feeType, FEE_TYPE.UKT)
    assert.deepEqual(
      (await flagsOf(i.receipt)).filter(f => f.kind.startsWith('TARIF')),
      [],
    ) // KIP paid the published tariff
  }

  const a2 = await signAcknowledge(W.a2, STUDENT.a2)
  assert.equal(a2.received, a2.committed)
  const a3 = await signAcknowledge(W.a3, STUDENT.a3)
  assert.deepEqual([a3.committed, a3.received], [ALLOWANCE, ALLOWANCE - 200_000])
  batch = ok(await req('GET', `${url.kip}/batches/${batch.id}`))
  assert.deepEqual([batchItem(batch, STUDENT.a2).onChain, batchItem(batch, STUDENT.a2).acknowledgement], ['ACKNOWLEDGED', 'ACKNOWLEDGED'])
  assert.deepEqual([batchItem(batch, STUDENT.a3).onChain, batchItem(batch, STUDENT.a3).acknowledgement], ['DISPUTED', 'DISPUTED'])
})

test('e. program revised after authorization → kip-service cancels before paying', async () => {
  let batch = ok(
    await req('POST', `${url.kip}/batches`, {
      fundId,
      semester: SEMESTER,
      students: [{ nim: STUDENT.a1, wallet: W.a1.address, golongan: 1, allowance: ALLOWANCE }],
    }),
    201,
  )
  assert.equal(batchItem(batch, STUDENT.a1).result, 'LULUS')
  batch = ok(await req('POST', `${url.kip}/batches/${batch.id}/authorize`))
  assert.equal(batchItem(batch, STUDENT.a1).onChain, 'AUTHORIZED')

  await revise(url.campusA, KSA, STUDENT.a3, 'IF2201', 79)
  batch = ok(await req('POST', `${url.kip}/batches/${batch.id}/disburse`))
  const i = batchItem(batch, STUDENT.a1)
  assert.deepEqual([i.state, i.onChain, i.cancelReason], ['cancelled', 'CANCELLED', REASONS.discrepancy(KSA)])
  await sync()
  const payouts = ok(await req<any[]>('GET', `${url.gateway}/settlements?nim=${STUDENT.a1}`)).filter(s => s.memo?.fundId === fundId)
  assert.deepEqual(payouts, []) // the bank was never asked to pay
  assert.deepEqual(
    (await statement(STUDENT.a1)).filter(c => c.kind === 'TRANSFER'),
    [],
  )
})

test('f. UKT above the published tariff is flagged, not blocked', async () => {
  const paid = await payUkt(KSA, STUDENT.a3, 5_500_000, 3)
  const receipt = receiptOf(paid)
  await sync()
  assert.ok((await entry(KSA, receipt)).bankAt > 0n)
  const [flag] = await flagsOf(receipt)
  assert.equal(flag?.kind, 'TARIF_TIDAK_SESUAI')
  assert.deepEqual(
    [flag?.detail.tariff, flag?.detail.charged, flag?.detail.golongan, flag?.detail.academicYear],
    [UKT.golongan3, 5_500_000, 3, 2025],
  )
})

test('g. bank-gateway and kip-service: no valid token → 401; campus staff and students see only their own', async () => {
  const none = { token: null }
  assert.equal((await http('GET', `${url.gateway}/settlements`, undefined, none)).status, 401)
  assert.equal((await http('POST', `${url.gateway}/sync`, undefined, none)).status, 401)
  assert.equal((await http('GET', `${url.kip}/funds`, undefined, none)).status, 401)
  // a token for another service is not accepted
  const forCampus = serviceToken(SECRET[KSA], adminOf(KSA))
  assert.equal((await http('GET', `${url.gateway}/settlements`, undefined, { token: forCampus })).status, 401)
  const wrongAud = serviceToken(SECRET.GATEWAY, { sub: 'lldikti', role: 'pemerintah', aud: KIP_AUDIENCE })
  assert.equal((await http('GET', `${url.gateway}/settlements`, undefined, { token: wrongAud })).status, 401)

  const ksb = { token: serviceToken(SECRET.GATEWAY, { ...adminOf(KSB), aud: BANK_GATEWAY_AUDIENCE }) }
  const rows = ok(await http<{ program: string }[]>('GET', `${url.gateway}/settlements`, undefined, ksb))
  assert.ok(rows.length > 0 && rows.every(r => r.program === KSB))
  assert.equal((await http('GET', `${url.gateway}/settlements?program=${encodeURIComponent(KSA)}`, undefined, ksb)).status, 403)

  const student = (nim: string, aud: string, secret: string) => ({
    token: serviceToken(secret, { sub: nim, role: 'mahasiswa', program: KSA, nim, aud }),
  })
  const a2 = student(STUDENT.a2, BANK_GATEWAY_AUDIENCE, SECRET.GATEWAY)
  const own = ok(await http<{ nim: string }[]>('GET', `${url.gateway}/settlements`, undefined, a2))
  assert.ok(own.length > 0 && own.every(r => r.nim === STUDENT.a2))
  assert.equal((await http('GET', `${url.gateway}/settlements?nim=${STUDENT.a1}`, undefined, a2)).status, 403)
  assert.equal((await http('POST', `${url.gateway}/sync`, undefined, a2)).status, 403)
  assert.equal((await http('GET', `${url.gateway}/flags`, undefined, a2)).status, 403)

  const path = `${url.kip}/disbursements/${fundId}/${SEMESTER}/${STUDENT.a2}`
  assert.equal((await http('GET', path, undefined, student(STUDENT.a2, KIP_AUDIENCE, SECRET.KIP))).status, 200)
  assert.equal((await http('GET', path, undefined, student(STUDENT.a3, KIP_AUDIENCE, SECRET.KIP))).status, 403)
  assert.equal((await http('GET', `${url.kip}/funds`, undefined, student(STUDENT.a2, KIP_AUDIENCE, SECRET.KIP))).status, 403)
  const kipAdmin = { token: serviceToken(SECRET.KIP, { ...adminOf(KSA), aud: KIP_AUDIENCE }) }
  assert.equal((await http('POST', `${url.kip}/check`, { semester: SEMESTER, nims: [STUDENT.a1] }, kipAdmin)).status, 403)
})

test('h. new read endpoints: tariffs via campus-adapter, audit and kwitansi data from the gateway, batch and student lists', async () => {
  // campus-adapter publishes a non-UKT tariff with the campus key and lists every tariff with its versions
  ok(await http('POST', `${url.campusA}/fees`, { academicYear: 2025, feeType: 'WISUDA', amount: 750_000 }), 201)
  assert.equal((await http('POST', `${url.campusA}/fees`, { academicYear: 2025, feeType: 'WISUDA', amount: 800_000 })).status, 400) // reason
  ok(await http('POST', `${url.campusA}/fees`, { academicYear: 2025, feeType: 'WISUDA', amount: 800_000, reason: 'Gedung baru' }), 201)
  const fees = ok(await http<any[]>('GET', `${url.campusA}/fees`))
  const wisuda = fees.find(f => f.feeType === 'WISUDA')
  assert.deepEqual(
    wisuda.versions.map((v: any) => [v.amount, v.reason]),
    [
      [750_000, null],
      [800_000, 'Gedung baru'],
    ],
  )
  assert.equal(wisuda.current.amount, 800_000)

  // audit: the hidden KSB payment is shown with its NIM; clean rows only masked
  const audit = ok(await req<any[]>('GET', `${url.gateway}/audit`))
  const hidden = audit.find(r => r.state === 'TIDAK DICATAT KAMPUS' && r.program === KSB)
  assert.equal(hidden?.nim, STUDENT.b1)
  for (const r of audit.filter(x => x.clean)) assert.equal(r.nim, null)
  assert.ok(audit.some(r => r.kip && r.fundId === fundId))

  // the kwitansi source of a payment: the hashed record with its ref, for the payer; the receipt hash recomputes
  const own = (ok(await req<any[]>('GET', `${url.gateway}/settlements?nim=${STUDENT.a3}`)) as any[]).find(s => s.payer === 'MAHASISWA')
  const a3 = {
    token: serviceToken(SECRET.GATEWAY, { sub: STUDENT.a3, role: 'mahasiswa', program: KSA, nim: STUDENT.a3, aud: BANK_GATEWAY_AUDIENCE }),
  }
  const detail = ok(await http('GET', `${url.gateway}/receipts/${own.receipt}`, undefined, a3))
  assert.equal(
    receiptHash({
      programId: programIdOf(detail.program),
      nim: detail.nim,
      semester: detail.semester,
      payer: detail.payer,
      feeType: detail.feeType,
      amount: detail.amount,
      paidAt: detail.paidAt,
      ref: detail.ref,
    }),
    own.receipt,
  )
  assert.equal(
    (
      await http('GET', `${url.gateway}/receipts/${own.receipt}`, undefined, {
        token: serviceToken(SECRET.GATEWAY, {
          sub: STUDENT.a1,
          role: 'mahasiswa',
          program: KSA,
          nim: STUDENT.a1,
          aud: BANK_GATEWAY_AUDIENCE,
        }),
      })
    ).status,
    403,
  )

  // the funder's batch list, and a student's own disbursements with what a proof of receipt needs
  const batches = ok(await req<any[]>('GET', `${url.kip}/batches`))
  assert.ok(batches.length >= 2 && batches.every(b => b.fundCode === 'KIP-KULIAH-2025'))
  const mine = ok(
    await http<any[]>('GET', `${url.kip}/disbursements`, undefined, {
      token: serviceToken(SECRET.KIP, { sub: STUDENT.a2, role: 'mahasiswa', program: KSA, nim: STUDENT.a2, aud: KIP_AUDIENCE }),
    }),
  )
  assert.equal(mine[0].state, 'ACKNOWLEDGED')
  assert.equal(nimHash(STUDENT.a2, mine[0].nimSalt), mine[0].nimHash)
})

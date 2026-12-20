// Bank gateway: holds only the partner bank's BANK key. Reads every settlement from the core bank's feed, stores it with
// its receipt hash (receiptHash v2, salted by the bank's `ref`), records it with PaymentLedger.settle and then tells the
// campus, which books the same receipt with its own key. Also records refunds (recipient wallet + amount commitment),
// settles EducationFund payouts against the UKT receipt it recorded, and flags charges that differ from the published
// tariff or that charge the same student twice. Flags never block a payment.
import { createHmac } from 'node:crypto'
import {
  type ConsortiumDeployment,
  chainFor,
  educationFundAbi,
  feeScheduleAbi,
  paymentLedgerAbi,
  programIdOf,
  revertName,
  rpcTransport,
  send,
} from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { amountCommitment, FEE_TYPE, type FeeType, feeTypeCode, type Payer, type PaymentRecord, receiptHash } from '@elise/hashing'
import { CONFIRM_REFUND_TYPES, paymentLedgerDomain } from '@elise/hashing/typed-data'
import {
  assertSecret,
  authenticate,
  BANK_GATEWAY_AUDIENCE,
  forbidden,
  isStaffOf,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import {
  createPublicClient,
  getAddress,
  type Hex,
  isAddress,
  isAddressEqual,
  isHex,
  type PublicClient,
  parseSignature,
  recoverTypedDataAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { type AuditInput, auditRows, maskNim, type RefundOnChain } from './audit.ts'
import { academicYearOf, doubleCharged, type PaymentKey, tariffFlag } from './checks.ts'
import { openStore, type Refund, randomHex32, type Settlement } from './store.ts'

export { type AuditRow, auditRows, auditState, maskNim } from './audit.ts'
export { academicYearOf, doubleCharged, tariffFlag } from './checks.ts'
export { openStore } from './store.ts'

export type CampusEndpoint = { url: string; secret?: string }

export type Config = {
  bankKey: Hex
  /** core banking API (event feed, refunds) */
  bankUrl: string
  /** this gateway's client key at the core bank */
  bankApiKey?: string
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  /** ':memory:' for tests */
  dataDir: string
  rpcPollMs?: number
  /** campus-adapter per program code, told about each settlement so the campus books it */
  campuses?: Record<string, CampusEndpoint>
  /** secret shared with the portal for service tokens (SERVICE_AUTH_SECRET, at least 32 characters; required) */
  auth: { secret: string }
}

/** Settlement as the core bank's feed serves it. */
export type BankSettlement = {
  id: number
  kind: 'PAYMENT' | 'TRANSFER' | 'REFUND'
  program: string
  nim: string
  semester: number
  payer: string | null
  feeType: string | null
  golongan: number | null
  amount: number
  at: number
  ref: Hex
  refundOf: number | null
  memo: Record<string, unknown> | null
}

/** Body the campus receives at POST /payments/notify, signed with HMAC-SHA256 in `x-elise-signature`. */
export type CampusNotice = { receipt: Hex; record: PaymentRecord; golongan: number | null }
export const SIGNATURE_HEADER = 'x-elise-signature'
export const signNotice = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

export const REFUND_STATES = ['NONE', 'REFUND_RECORDED', 'REFUND_CONFIRMED', 'REFUND_DISPUTED'] as const

class GatewayError extends Error {
  readonly status: ContentfulStatusCode
  constructor(status: ContentfulStatusCode, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: ContentfulStatusCode, message: string) => new GatewayError(status, message)

const PAYERS: readonly string[] = ['MAHASISWA', 'KIP']
const isFeeType = (t: unknown): t is FeeType => typeof t === 'string' && t in FEE_TYPE
const FEE_NAMES = Object.fromEntries(Object.entries(FEE_TYPE).map(([k, v]) => [v, k])) as Record<number, FeeType>
const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/

/** Runs async jobs one at a time, so two writes never race for the same nonce. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

/** The fund disbursement a payout pays for, from the payout's memo. */
export function fundMemo(memo: Record<string, unknown> | null): { fundId: Hex; semesterId: number; nimHash: Hex } | null {
  if (!memo || memo.fundId === undefined) return null
  const { fundId, semesterId, nimHash } = memo
  if (typeof fundId !== 'string' || !HEX32.test(fundId) || typeof nimHash !== 'string' || !HEX32.test(nimHash)) return null
  if (!Number.isInteger(semesterId) || (semesterId as number) <= 0 || (semesterId as number) > 0xffffffff) return null
  return { fundId: fundId as Hex, semesterId: semesterId as number, nimHash: nimHash as Hex }
}

export function createGateway(config: Config) {
  const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
  if (dep.chainId !== config.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.chainId}`)
  const account = privateKeyToAccount(config.bankKey)
  const chain = chainFor(config.chainId, config.rpcUrl)
  const conn = {
    chain,
    client: createPublicClient({
      chain,
      transport: rpcTransport(config.rpcUrl),
      pollingInterval: config.rpcPollMs ?? 4000,
    }) as PublicClient,
  }
  const store = openStore(config.dataDir)
  const exclusive = serial()
  const ledger = { address: dep.payments, abi: paymentLedgerAbi } as const
  const fund = { address: dep.fund, abi: educationFundAbi } as const
  const fees = { address: dep.fees, abi: feeScheduleAbi } as const

  async function bank<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${config.bankUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(config.bankApiKey ? { 'x-api-key': config.bankApiKey } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) throw fail(res.status >= 500 ? 502 : (res.status as ContentfulStatusCode), `Bank: ${json.error ?? res.status}`)
    return json
  }

  const recordOf = (
    s: Pick<Settlement, 'program' | 'nim' | 'semester' | 'payer' | 'fee_type' | 'amount' | 'at' | 'ref'>,
  ): PaymentRecord => ({
    programId: programIdOf(s.program),
    nim: s.nim,
    semester: s.semester,
    payer: s.payer as Payer,
    feeType: s.fee_type as FeeType,
    amount: s.amount,
    paidAt: s.at,
    ref: s.ref,
  })

  /** Store every new settlement from the bank's feed (receipt computed here), advancing the cursor with it. */
  async function pull() {
    for (;;) {
      const batch = await bank<BankSettlement[]>('GET', `/events?after=${store.cursor()}`)
      if (!batch.length) return
      for (const s of batch) {
        const base = {
          bank_id: s.id,
          kind: s.kind,
          program: s.program,
          nim: s.nim,
          semester: s.semester,
          payer: s.payer,
          fee_type: s.feeType,
          golongan: s.golongan,
          amount: s.amount,
          at: s.at,
          ref: s.ref,
          refund_of: s.refundOf,
          memo: s.memo ? JSON.stringify(s.memo) : null,
        }
        const valid =
          dep.programCodes.includes(s.program) &&
          PAYERS.includes(s.payer ?? '') &&
          isFeeType(s.feeType) &&
          Number.isInteger(s.semester) &&
          s.semester > 0
        if (s.kind === 'TRANSFER' || !valid) {
          store.addSettlement({
            ...base,
            receipt: null,
            state: s.kind === 'TRANSFER' ? 'info' : 'rejected',
            campus_state: null,
            fund_state: null,
          })
          if (!valid && s.kind !== 'TRANSFER') store.update(s.id, { error: 'prodi, pembayar, atau jenis biaya tidak dikenal' })
          continue
        }
        const receipt = receiptHash(recordOf(base))
        if (s.kind === 'REFUND') {
          store.addSettlement({ ...base, receipt, state: 'info', campus_state: null, fund_state: null })
          const req = s.refundOf === null ? undefined : store.refundForPayment(s.refundOf)
          if (req && req.refund_bank_id === null) {
            store.updateRefund(req.receipt, {
              refund_bank_id: s.id,
              refund_receipt: receipt,
              amount: s.amount,
              amount_hash: amountCommitment(s.amount, req.salt),
            })
          }
          continue
        }
        store.addSettlement({
          ...base,
          receipt,
          state: 'pending',
          campus_state: config.campuses?.[s.program] ? 'pending' : 'none',
          fund_state: fundMemo(s.memo) ? 'pending' : null,
        })
      }
    }
  }

  const paymentKey = (s: Settlement): PaymentKey => ({
    receipt: s.receipt as Hex,
    program: s.program,
    nim: s.nim,
    semester: s.semester,
    feeType: s.fee_type ?? '',
    payer: s.payer ?? '',
    refunded: store.isRefunded(s.bank_id),
  })

  /** Off-chain flags: charge vs the tariff in force now, and a second payment of the same fee. */
  async function check(s: Settlement) {
    const feeType = s.fee_type as FeeType
    const academicYear = academicYearOf(s.semester)
    const golongan = s.golongan ?? 0
    const [version, found] = await conn.client.readContract({
      ...fees,
      functionName: 'current',
      args: [programIdOf(s.program), academicYear, feeTypeCode(feeType), golongan],
    })
    const tariff = tariffFlag(
      s.amount,
      { found, amount: version.amount, effectiveFrom: version.effectiveFrom },
      { academicYear, feeType, golongan },
    )
    if (tariff) store.addFlag(s, tariff)
    const twice = doubleCharged(paymentKey(s), store.paymentsOf(s.program, s.nim, s.semester).map(paymentKey))
    for (const p of twice) {
      const others = twice.filter(o => o.receipt !== p.receipt).map(o => ({ receipt: o.receipt, payer: o.payer }))
      store.addFlag(
        { receipt: p.receipt, program: p.program, nim: p.nim, semester: p.semester },
        { kind: 'BAYAR_GANDA', detail: { feeType, payer: p.payer, others } },
      )
    }
  }

  async function settlePending() {
    for (const s of store.pendingPayments()) {
      await check(s)
      const programId = programIdOf(s.program)
      const receipt = s.receipt as Hex
      try {
        const { hash } = await send(conn, account, {
          ...ledger,
          functionName: 'settle',
          args: [programId, receipt, feeTypeCode(s.fee_type as FeeType)],
        })
        store.update(s.bank_id, { state: 'settled', tx: hash, error: null })
      } catch (e) {
        const name = revertName(e)
        if (name === 'AlreadyRecorded') {
          const entry = await conn.client.readContract({ ...ledger, functionName: 'entry', args: [programId, receipt] })
          if (entry.bankAt > 0n) {
            store.update(s.bank_id, { state: 'settled', error: null })
            continue
          }
        }
        if (name) {
          store.update(s.bank_id, { state: 'failed', error: name })
          continue
        }
        store.update(s.bank_id, { error: (e as Error).message })
        throw e // chain unreachable: keep the order, retry on the next pass
      }
    }
  }

  async function recordRefunds() {
    for (const r of store.refundsToRecord()) {
      const programId = programIdOf(r.program)
      store.updateRefund(r.receipt, { state: 'recording' })
      try {
        const { hash } = await send(conn, account, {
          ...ledger,
          functionName: 'recordRefund',
          args: [programId, r.receipt, r.refund_receipt as Hex, r.recipient, r.amount_hash as Hex],
        })
        store.updateRefund(r.receipt, { state: 'recorded', tx: hash, error: null })
      } catch (e) {
        const name = revertName(e)
        if (name === 'RefundExists') {
          const onChain = await conn.client.readContract({ ...ledger, functionName: 'refund', args: [programId, r.receipt] })
          if (onChain.refundReceipt === r.refund_receipt) {
            store.updateRefund(r.receipt, { state: 'recorded', error: null })
            continue
          }
        }
        if (!name) throw e
        store.updateRefund(r.receipt, { state: 'failed', error: name })
      }
    }
  }

  async function settleFunds() {
    for (const s of store.unfunded()) {
      const memo = fundMemo(s.memo ? (JSON.parse(s.memo) as Record<string, unknown>) : null)
      if (!memo) {
        store.update(s.bank_id, { fund_state: 'failed', fund_error: 'memo dana tidak valid' })
        continue
      }
      try {
        const { hash } = await send(conn, account, {
          ...fund,
          functionName: 'settle',
          args: [memo.fundId, memo.semesterId, memo.nimHash, s.receipt as Hex],
        })
        store.update(s.bank_id, { fund_state: 'settled', fund_tx: hash, fund_error: null })
      } catch (e) {
        const name = revertName(e)
        if (name) {
          const d = await conn.client.readContract({
            ...fund,
            functionName: 'disbursement',
            args: [memo.fundId, memo.semesterId, memo.nimHash],
          })
          if (d.receipt === s.receipt) store.update(s.bank_id, { fund_state: 'settled', fund_error: null })
          else store.update(s.bank_id, { fund_state: 'failed', fund_error: name })
          continue
        }
        throw e
      }
    }
  }

  /** Tell each campus about receipts the bank recorded; a campus that is down is retried on the next pass. */
  async function notifyCampuses() {
    for (const s of store.unnotified()) {
      const campus = config.campuses?.[s.program]
      if (!campus) {
        store.update(s.bank_id, { campus_state: 'none' })
        continue
      }
      const notice: CampusNotice = { receipt: s.receipt as Hex, record: recordOf(s), golongan: s.golongan }
      const body = JSON.stringify(notice)
      try {
        const res = await fetch(`${campus.url}/payments/notify`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(campus.secret ? { [SIGNATURE_HEADER]: signNotice(campus.secret, body) } : {}),
          },
          body,
        })
        if (res.ok) store.update(s.bank_id, { campus_state: 'notified', campus_error: null })
        else store.update(s.bank_id, { campus_error: `${res.status} ${(await res.text()).slice(0, 300)}` })
      } catch (e) {
        store.update(s.bank_id, { campus_error: (e as Error).message })
      }
    }
  }

  /** One pass: read the feed, record settlements and refunds, settle fund payouts, notify campuses. */
  function sync() {
    return exclusive(async () => {
      await pull()
      await settlePending()
      await recordRefunds()
      await settleFunds()
      await notifyCampuses()
      return { cursor: store.cursor() }
    })
  }

  async function refundView(r: Refund) {
    const onChain = await conn.client.readContract({ ...ledger, functionName: 'refund', args: [programIdOf(r.program), r.receipt] })
    return {
      receipt: r.receipt,
      program: r.program,
      refundReceipt: r.refund_receipt,
      recipient: r.recipient,
      amount: r.amount,
      salt: r.salt,
      amountHash: r.amount_hash,
      state: r.state,
      tx: r.tx,
      error: r.error,
      onChain: REFUND_STATES[onChain.state] ?? 'NONE',
    }
  }

  function refund(receiptIn: string) {
    const r = isHex(receiptIn) ? store.refund(receiptIn) : undefined
    if (!r) throw fail(404, 'Refund tidak ditemukan')
    return refundView(r)
  }

  /**
   * Refund a payment the bank recorded to `recipient` (the payer's wallet). The salt is stored before the bank moves
   * money; the commitment keccak256(abi.encode(amount, salt)) goes on-chain, and the salt is handed to the recipient.
   */
  async function requestRefund(receiptIn: unknown, recipientIn: unknown, amountIn?: unknown) {
    if (typeof receiptIn !== 'string' || !HEX32.test(receiptIn)) throw fail(400, 'receipt tidak valid')
    if (typeof recipientIn !== 'string' || !isAddress(recipientIn, { strict: false })) throw fail(400, 'recipient harus alamat dompet')
    const receipt = receiptIn as Hex
    const recipient = getAddress(recipientIn)
    await exclusive(async () => {
      const p = store.byReceipt(receipt)
      if (p?.kind !== 'PAYMENT') throw fail(404, 'Pembayaran tidak ditemukan di bank')
      if (p.state !== 'settled') throw fail(409, 'Pembayaran belum tercatat di PaymentLedger')
      const amount = amountIn === undefined || amountIn === null ? p.amount : Number(amountIn)
      if (!Number.isInteger(amount) || amount <= 0 || amount > p.amount) throw fail(400, 'Jumlah refund tidak valid')
      let r = store.refund(receipt)
      if (r && r.refund_bank_id !== null) throw fail(409, 'Pembayaran ini sudah direfund')
      if (!r) {
        store.addRefund({
          receipt,
          program: p.program,
          payment_bank_id: p.bank_id,
          recipient,
          salt: randomHex32(),
          requested_amount: amount,
        })
        r = store.refund(receipt) as Refund
      }
      await bank('POST', '/refunds', { settlementId: p.bank_id, amount: r.requested_amount, idempotencyKey: `refund:${receipt}` })
    })
    await sync()
    return refund(receipt)
  }

  /** Refund requests, newest first; `salt` only for the student who is owed the refund (to sign the confirmation). */
  async function refunds(filter: { program?: string; nim?: string }, withSalt: boolean) {
    const rows = store.refunds().filter(r => (!filter.program || r.program === filter.program) && (!filter.nim || r.nim === filter.nim))
    return Promise.all(
      rows.map(async r => {
        const { salt, ...view } = await refundView(r)
        return {
          ...view,
          nim: r.nim,
          semester: r.semester,
          feeType: r.fee_type,
          requestedAmount: r.requested_amount,
          requestedAt: r.created_at,
          ...(withSalt ? { salt } : {}),
        }
      }),
    )
  }

  /**
   * Relay the recipient's ConfirmRefund signature (EIP-712, made in the student's own wallet). The gateway only pays the
   * gas: PaymentLedger checks that the signer is the refund's recipient and compares the commitments.
   */
  async function confirmRefund(receiptIn: string, receivedHashIn: unknown, signatureIn: unknown) {
    const r = HEX32.test(receiptIn) ? store.refund(receiptIn as Hex) : undefined
    if (!r) throw fail(404, 'Refund tidak ditemukan')
    if (typeof receivedHashIn !== 'string' || !HEX32.test(receivedHashIn)) throw fail(400, 'receivedHash tidak valid')
    if (typeof signatureIn !== 'string' || !SIGNATURE.test(signatureIn)) throw fail(400, 'Tanda tangan tidak valid')
    const receivedHash = receivedHashIn as Hex
    const signature = signatureIn as Hex
    const programId = programIdOf(r.program)
    await exclusive(async () => {
      const onChain = await conn.client.readContract({ ...ledger, functionName: 'refund', args: [programId, r.receipt] })
      if (REFUND_STATES[onChain.state] !== 'REFUND_RECORDED') throw fail(409, 'Refund ini belum tercatat di chain atau sudah dikonfirmasi')
      const signer = await recoverTypedDataAddress({
        domain: paymentLedgerDomain(config.chainId, dep.payments),
        types: CONFIRM_REFUND_TYPES,
        primaryType: 'ConfirmRefund',
        message: { programId, receipt: r.receipt, refundReceipt: onChain.refundReceipt, receivedHash },
        signature,
      })
      if (!isAddressEqual(signer, onChain.recipient))
        throw fail(400, `Tanda tangan bukan dari dompet penerima refund (${onChain.recipient})`)
      const { r: sr, s: ss, v, yParity } = parseSignature(signature)
      await send(conn, account, {
        ...ledger,
        functionName: 'confirmRefund',
        args: [programId, r.receipt, receivedHash, Number(v ?? BigInt(yParity + 27)), sr, ss],
      })
    })
    return refund(r.receipt)
  }

  /** Every receipt on-chain for each program (or one), joined with the bank's settlements, flags and refunds. */
  async function audit(program?: string) {
    const programs = program ? [program] : dep.programCodes
    const inputs: AuditInput[] = []
    for (const code of programs) {
      const programId = programIdOf(code)
      const [ids, entries] = await conn.client.readContract({ ...ledger, functionName: 'ledger', args: [programId] })
      const rows = await Promise.all(
        ids.map(async (receipt, i): Promise<AuditInput> => {
          const e = entries[i] as (typeof entries)[number]
          const s = store.byReceipt(receipt)
          const f = await conn.client.readContract({ ...ledger, functionName: 'refund', args: [programId, receipt] })
          const local = store.refund(receipt)
          return {
            program: code,
            receipt,
            feeType: FEE_NAMES[e.feeType] ?? String(e.feeType),
            bankAt: Number(e.bankAt),
            campusAt: Number(e.campusAt),
            bank: s
              ? {
                  nim: s.nim,
                  semester: s.semester,
                  payer: s.payer,
                  amount: s.amount,
                  at: s.at,
                  kip: s.payer === 'KIP',
                  fundId: fundMemo(s.memo ? (JSON.parse(s.memo) as Record<string, unknown>) : null)?.fundId ?? null,
                }
              : null,
            flags: store.flags({ receipt }).map(x => ({ kind: x.kind, detail: JSON.parse(x.detail) as Record<string, unknown> })),
            refund:
              f.state === 0
                ? null
                : { state: REFUND_STATES[f.state] as RefundOnChain, amount: local?.amount ?? null, requestedAt: local?.created_at ?? null },
          }
        }),
      )
      inputs.push(...rows)
    }
    return auditRows(inputs)
  }

  /**
   * Everything a receipt (kwitansi) of one payment needs: the record that hashes to the receipt (with the bank's `ref`,
   * the salt), the chain's view of it, and its refund with the refund settlement's record and the amount salt. With
   * `redact`, a payment both sides recorded with no flag and no refund comes back without NIM and ref.
   */
  async function receiptDetail(receiptIn: string, redact: boolean) {
    const p = HEX32.test(receiptIn) ? store.byReceipt(receiptIn as Hex) : undefined
    if (p?.kind !== 'PAYMENT' || !p.receipt) throw fail(404, 'Pembayaran tidak ditemukan di bank')
    const programId = programIdOf(p.program)
    const [e, f] = await Promise.all([
      conn.client.readContract({ ...ledger, functionName: 'entry', args: [programId, p.receipt] }),
      conn.client.readContract({ ...ledger, functionName: 'refund', args: [programId, p.receipt] }),
    ])
    const r = store.refund(p.receipt)
    const rs = r?.refund_bank_id ? store.settlement(r.refund_bank_id) : undefined
    const flags = store.flags({ receipt: p.receipt }).map(x => ({ kind: x.kind, detail: JSON.parse(x.detail) as Record<string, unknown> }))
    const clean = e.bankAt > 0n && e.campusAt > 0n && !flags.length && f.state === 0
    const hide = redact && clean
    return {
      receipt: p.receipt,
      program: p.program,
      nim: hide ? null : p.nim,
      nimMasked: maskNim(p.nim),
      semester: p.semester,
      payer: p.payer,
      feeType: p.fee_type,
      golongan: p.golongan,
      amount: p.amount,
      paidAt: p.at,
      ref: hide ? null : p.ref,
      fundId: fundMemo(p.memo ? (JSON.parse(p.memo) as Record<string, unknown>) : null)?.fundId ?? null,
      chain: { bankAt: Number(e.bankAt), campusAt: Number(e.campusAt), feeType: FEE_NAMES[e.feeType] ?? null },
      flags,
      refund:
        r && rs && f.state !== 0
          ? {
              refundReceipt: r.refund_receipt,
              recipient: r.recipient,
              amount: rs.amount,
              at: rs.at,
              ref: hide ? null : rs.ref,
              salt: hide ? null : r.salt,
              state: REFUND_STATES[f.state] ?? 'NONE',
            }
          : null,
      redacted: hide,
    }
  }

  function settlements(filter: { program?: string; nim?: string }) {
    return store.settlements(filter).map(({ ref: _ref, memo, ...s }) => ({
      ...s,
      memo: memo ? (JSON.parse(memo) as Record<string, unknown>) : null,
      flags: s.receipt
        ? store.flags({ receipt: s.receipt }).map(f => ({ kind: f.kind, detail: JSON.parse(f.detail) as Record<string, unknown> }))
        : [],
    }))
  }

  const flags = (program?: string) => store.flags({ program }).map(f => ({ ...f, detail: JSON.parse(f.detail) as Record<string, unknown> }))

  /** Program and student of a payment the gateway knows, for access checks. */
  const owner = (receipt: string) => {
    const p = HEX32.test(receipt) ? store.byReceipt(receipt as Hex) : undefined
    return p ? { program: p.program, nim: p.nim } : undefined
  }

  return {
    address: account.address,
    sync,
    requestRefund,
    refund,
    refunds,
    confirmRefund,
    audit,
    receiptDetail,
    settlements,
    flags,
    owner,
    close: () => store.close(),
  }
}

export type Gateway = ReturnType<typeof createGateway>

type AuthEnv = { Variables: { claims: ServiceClaims } }

/**
 * Who may call what. Pemerintah (audit) sees everything and may sync and refund; campus staff only their own program,
 * refunds by its admin; a student only their own settlements and refunds.
 */
function rules(c: Context<AuthEnv>) {
  const k = c.get('claims')
  const gov = k.role === 'pemerintah'
  const deny = (ok: boolean) => {
    if (!ok) throw forbidden()
  }
  return {
    claims: k,
    gov,
    sync: () => deny(gov || k.role === 'admin'),
    /** The filter this caller may use: a campus is pinned to its program, a student to their own NIM. */
    scope(filter: { program?: string; nim?: string }) {
      if (gov) return filter
      const program = k.program as string
      if (filter.program && filter.program !== program) throw forbidden('Hanya data prodi sendiri')
      if (k.role === 'mahasiswa') {
        if (filter.nim && filter.nim !== k.nim) throw forbidden('Hanya data milik sendiri')
        return { program, nim: k.nim }
      }
      return { ...filter, program }
    },
    flags(program?: string) {
      if (gov) return program
      deny(isStaffOf(k, k.program as string))
      if (program && program !== k.program) throw forbidden('Hanya data prodi sendiri')
      return k.program
    },
    audit: () => deny(gov),
    /** Relaying a refund confirmation: only the student who paid (the signature itself is checked on-chain). */
    confirm(owner: { program: string; nim: string } | undefined) {
      if (!owner) return
      deny(k.role === 'mahasiswa' && k.program === owner.program && k.nim === owner.nim)
    },
    /** A payment's refund: pemerintah, staff of its program (only admins may request), or the student who paid. */
    payment(owner: { program: string; nim: string } | undefined, write: boolean) {
      if (gov || !owner) return // unknown receipts fall through to the 404 below
      if (write) return deny(isStaffOf(k, owner.program, ['admin']))
      deny(isStaffOf(k, owner.program) || (k.role === 'mahasiswa' && k.program === owner.program && k.nim === owner.nim))
    },
  }
}

export function createApp(config: Config) {
  assertSecret(config.auth?.secret) // before any store opens
  const { secret } = config.auth
  const gateway = createGateway(config)
  const app = new Hono<AuthEnv>()
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    return c.json({ error: e.message, revert: revertName(e) ?? null }, e instanceof GatewayError ? e.status : 500)
  })
  const open = (c: Context) =>
    (c.req.method === 'GET' && c.req.path === '/health') || (c.req.method === 'POST' && c.req.path === '/bank/events')
  app.use('*', async (c, next) => {
    if (!open(c)) c.set('claims', authenticate(c.req.header('authorization'), { secret, audience: BANK_GATEWAY_AUDIENCE }))
    return next()
  })
  app.get('/health', c => c.json({ ok: true, address: gateway.address }))
  // the core bank pings here after each settlement; the pass itself reads the authenticated feed
  app.post('/bank/events', c => {
    gateway.sync().catch(e => console.error('sync:', revertName(e) ?? (e as Error).message))
    return c.json({ ok: true }, 202)
  })
  app.post('/sync', async c => {
    rules(c).sync()
    return c.json(await gateway.sync())
  })
  app.get('/settlements', c => c.json(gateway.settlements(rules(c).scope({ program: c.req.query('program'), nim: c.req.query('nim') }))))
  app.get('/flags', c => c.json(gateway.flags(rules(c).flags(c.req.query('program')))))
  app.post('/refunds', async c => {
    const b = ((await c.req.json().catch(() => null)) ?? {}) as { receipt?: unknown; recipient?: unknown; amount?: unknown }
    rules(c).payment(typeof b.receipt === 'string' ? gateway.owner(b.receipt) : undefined, true)
    return c.json(await gateway.requestRefund(b.receipt, b.recipient, b.amount), 201)
  })
  app.get('/refunds', async c => {
    const r = rules(c)
    const scope = r.scope({ program: c.req.query('program'), nim: c.req.query('nim') })
    if (!r.gov && r.claims.role === 'mahasiswa') return c.json(await gateway.refunds(scope, true))
    if (!r.gov) r.flags(scope.program) // staff of the program only
    return c.json(await gateway.refunds(scope, false))
  })
  app.post('/refunds/:receipt/confirm', async c => {
    const receipt = c.req.param('receipt')
    rules(c).confirm(gateway.owner(receipt))
    const b = ((await c.req.json().catch(() => null)) ?? {}) as { receivedHash?: unknown; signature?: unknown }
    return c.json(await gateway.confirmRefund(receipt, b.receivedHash, b.signature))
  })
  app.get('/receipts/:receipt', async c => {
    const r = rules(c)
    r.payment(gateway.owner(c.req.param('receipt')), false)
    return c.json(await gateway.receiptDetail(c.req.param('receipt'), r.gov))
  })
  app.get('/audit', async c => {
    rules(c).audit()
    return c.json(await gateway.audit(c.req.query('program') || undefined))
  })
  app.get('/refunds/:receipt', async c => {
    rules(c).payment(gateway.owner(c.req.param('receipt')), false)
    return c.json(await gateway.refund(c.req.param('receipt')))
  })

  let timer: ReturnType<typeof setInterval> | undefined
  /** Runs sync every `ms` (0 = off), in case a webhook ping was missed. */
  const poll = (ms: number) => {
    if (timer) clearInterval(timer)
    timer = ms > 0 ? setInterval(() => gateway.sync().catch(e => console.error('sync:', revertName(e) ?? e.message)), ms) : undefined
  }
  return {
    app,
    gateway,
    poll,
    close: () => {
      poll(0)
      return gateway.close()
    },
  }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

/** `CODE=value` pairs separated by , ; or newline; the value may itself contain '='. */
export function parsePairs(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const pair of (raw ?? '').split(/[,;\n]/)) {
    const i = pair.indexOf('=')
    if (i <= 0) continue
    const [k, v] = [pair.slice(0, i).trim(), pair.slice(i + 1).trim()]
    if (k && v) out[k] = v
  }
  return out
}

export function configFromEnv(env = process.env): Config & { port: number; host: string; pollMs: number } {
  const urls = parsePairs(env.CAMPUS_URLS)
  const secrets = parsePairs(env.CAMPUS_CALLBACK_SECRETS)
  return {
    bankKey: need(env, 'BANK_KEY') as Hex,
    bankUrl: need(env, 'BANK_URL'),
    bankApiKey: env.BANK_API_KEY?.trim() || undefined,
    rpcUrl: need(env, 'RPC_URL'),
    chainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    dataDir: env.DATA_DIR ?? '.data',
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    campuses: Object.fromEntries(Object.entries(urls).map(([code, url]) => [code, { url, secret: secrets[code] }])),
    auth: { secret: secretFromEnv(env, 'bank-gateway') },
    port: Number(env.PORT ?? 4130),
    host: env.HOST ?? '127.0.0.1',
    pollMs: Number(env.POLL_MS ?? 5000),
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app, poll } = createApp(config)
  poll(config.pollMs)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`bank-gateway di http://${i.address}:${i.port}`),
  )
}

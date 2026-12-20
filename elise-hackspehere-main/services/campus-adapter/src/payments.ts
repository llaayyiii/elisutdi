// Campus payment book. The partner bank's gateway notifies the campus of every receipt it recorded with
// PaymentLedger.settle (POST /payments/notify, HMAC-signed); the campus checks the receipt hash against the record,
// keeps the record in its own book and books the same receipt on-chain with ITS OWN key (PaymentLedger.book).
// The ledger view compares the chain with this book, so a receipt the campus never booked, or booked and later
// dropped from its book, stays visible.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type ConsortiumDeployment, chainFor, paymentLedgerAbi, programIdOf, revertName, rpcTransport, send } from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { FEE_TYPE, type FeeType, feeTypeCode, type Payer, type PaymentRecord, receiptHash } from '@elise/hashing'
import type { Hono } from 'hono'
import { createPublicClient, type Hex, type PublicClient } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { guards } from './auth.ts'
import { fail } from './errors.ts'

export type PaymentsOptions = {
  /** shared with the bank gateway; when set, every notice must carry a valid x-elise-signature */
  bankCallbackSecret?: string
  /** book every valid notice right away (default true); false leaves booking to staff (POST /payments/:receipt/book) */
  autoBook?: boolean
}

type PaymentsConfig = PaymentsOptions & {
  campusKey: Hex
  programCode: string
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  dataDir: string
  rpcPollMs?: number
}

export type BookState = 'received' | 'booking' | 'booked' | 'failed'
export type BookRow = {
  receipt: Hex
  nim: string
  semester: number
  payer: Payer
  fee_type: FeeType
  amount: number
  paid_at: number
  ref: Hex
  golongan: number | null
  state: BookState
  tx: Hex | null
  error: string | null
  received_at: string
  updated_at: string
}

export const LEDGER_STATES = ['COCOK', 'TIDAK DICATAT KAMPUS', 'TANPA KONFIRMASI BANK', 'DIHAPUS DARI BUKU KAMPUS'] as const
export type LedgerState = (typeof LEDGER_STATES)[number]
const REFUND_STATES = ['NONE', 'REFUND_RECORDED', 'REFUND_CONFIRMED', 'REFUND_DISPUTED'] as const
const FEE_NAMES = Object.fromEntries(Object.entries(FEE_TYPE).map(([k, v]) => [v, k])) as Record<number, FeeType>

const SIGNATURE_HEADER = 'x-elise-signature'
const HEX32 = /^0x[0-9a-fA-F]{64}$/

function openBook(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'payments.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists book(
    receipt text primary key, nim text not null, semester integer not null, payer text not null, fee_type text not null,
    amount integer not null, paid_at integer not null, ref text not null, golongan integer, state text not null,
    tx text, error text, received_at text not null, updated_at text not null)`)
  return db
}

function validRecord(r: unknown): r is PaymentRecord {
  const x = r as Record<string, unknown> | null
  return (
    !!x &&
    typeof x.programId === 'string' &&
    HEX32.test(x.programId) &&
    typeof x.nim === 'string' &&
    x.nim.trim().length > 0 &&
    Number.isInteger(x.semester) &&
    (x.semester as number) > 0 &&
    (x.payer === 'MAHASISWA' || x.payer === 'KIP') &&
    typeof x.feeType === 'string' &&
    x.feeType in FEE_TYPE &&
    Number.isInteger(x.amount) &&
    (x.amount as number) > 0 &&
    Number.isInteger(x.paidAt) &&
    typeof x.ref === 'string' &&
    HEX32.test(x.ref)
  )
}

function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

export function createPayments(config: PaymentsConfig) {
  const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
  const programId = programIdOf(config.programCode)
  const account = privateKeyToAccount(config.campusKey)
  const chain = chainFor(config.chainId, config.rpcUrl)
  const conn = {
    chain,
    client: createPublicClient({
      chain,
      transport: rpcTransport(config.rpcUrl),
      pollingInterval: config.rpcPollMs ?? 4000,
    }) as PublicClient,
  }
  const ledger = { address: dep.payments, abi: paymentLedgerAbi } as const
  const db = openBook(config.dataDir)
  const exclusive = serial()
  const now = () => new Date().toISOString()
  const row = (receipt: Hex) => db.prepare('select * from book where receipt = ?').get(receipt) as BookRow | undefined
  const setRow = (receipt: Hex, state: BookState, extra: { tx?: Hex; error?: string | null } = {}) =>
    db
      .prepare('update book set state = ?, tx = coalesce(?, tx), error = ?, updated_at = ? where receipt = ?')
      .run(state, extra.tx ?? null, extra.error ?? null, now(), receipt)

  function verifySignature(raw: string, given: string | undefined) {
    if (!config.bankCallbackSecret) return
    const expected = Buffer.from(`sha256=${createHmac('sha256', config.bankCallbackSecret).update(raw).digest('hex')}`)
    const got = Buffer.from(given ?? '')
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw fail(401, 'Tanda tangan notifikasi bank tidak valid')
  }

  /** Book one received receipt on-chain with the campus key. Safe to repeat. */
  function book(receiptIn: string) {
    return exclusive(async () => {
      const r = HEX32.test(receiptIn) ? row(receiptIn as Hex) : undefined
      if (!r) throw fail(404, 'Pembayaran tidak ada di buku kampus')
      if (r.state === 'booked') return r
      setRow(r.receipt, 'booking')
      try {
        const { hash } = await send(conn, account, {
          ...ledger,
          functionName: 'book',
          args: [programId, r.receipt, feeTypeCode(r.fee_type)],
        })
        setRow(r.receipt, 'booked', { tx: hash })
      } catch (e) {
        const name = revertName(e)
        if (
          name === 'AlreadyRecorded' &&
          (await conn.client.readContract({ ...ledger, functionName: 'entry', args: [programId, r.receipt] })).campusAt > 0n
        ) {
          setRow(r.receipt, 'booked')
        } else {
          setRow(r.receipt, name ? 'failed' : 'received', { error: name ?? (e as Error).message })
          throw e
        }
      }
      return row(r.receipt) as BookRow
    })
  }

  /** A notice from the bank gateway: check it, keep it in the book, and (by default) book it on-chain. */
  async function notify(raw: string, signature: string | undefined) {
    verifySignature(raw, signature)
    let body: { receipt?: unknown; record?: unknown; golongan?: unknown }
    try {
      body = JSON.parse(raw)
    } catch {
      throw fail(400, 'Notifikasi bukan JSON')
    }
    const { receipt, record } = body
    if (typeof receipt !== 'string' || !HEX32.test(receipt) || !validRecord(record)) throw fail(400, 'Notifikasi tidak lengkap')
    if (record.programId.toLowerCase() !== programId.toLowerCase()) throw fail(403, 'Struk ini untuk prodi lain')
    if (receiptHash(record) !== receipt) throw fail(400, 'Hash struk tidak cocok dengan isi notifikasi')
    const golongan = Number.isInteger(body.golongan) ? (body.golongan as number) : null
    const t = now()
    db.prepare(`insert or ignore into book(receipt, nim, semester, payer, fee_type, amount, paid_at, ref, golongan, state, received_at, updated_at)
                values (?,?,?,?,?,?,?,?,?,'received',?,?)`).run(
      receipt,
      record.nim,
      record.semester,
      record.payer,
      record.feeType,
      record.amount,
      record.paidAt,
      record.ref,
      golongan,
      t,
      t,
    )
    if (config.autoBook === false) return row(receipt as Hex) as BookRow
    return book(receipt)
  }

  /** Every receipt on-chain for this program next to the campus book. The chain is the reference. */
  async function ledgerView(filter: { nim?: string; semester?: number } = {}) {
    const [ids, entries] = await conn.client.readContract({ ...ledger, functionName: 'ledger', args: [programId] })
    const rows = await Promise.all(
      ids.map(async (receipt, i) => {
        const e = entries[i] as (typeof entries)[number]
        const b = row(receipt)
        const booked = b?.state === 'booked'
        const state: LedgerState =
          e.bankAt > 0n && e.campusAt > 0n
            ? booked
              ? 'COCOK'
              : 'DIHAPUS DARI BUKU KAMPUS'
            : e.bankAt > 0n
              ? 'TIDAK DICATAT KAMPUS'
              : booked
                ? 'TANPA KONFIRMASI BANK'
                : 'DIHAPUS DARI BUKU KAMPUS'
        const f = await conn.client.readContract({ ...ledger, functionName: 'refund', args: [programId, receipt] })
        return {
          receipt,
          feeType: FEE_NAMES[e.feeType] ?? String(e.feeType),
          bankAt: Number(e.bankAt),
          campusAt: Number(e.campusAt),
          state,
          record: b
            ? {
                nim: b.nim,
                semester: b.semester,
                payer: b.payer,
                amount: b.amount,
                paidAt: b.paid_at,
                golongan: b.golongan,
                bookState: b.state,
              }
            : null,
          refund: f.state === 0 ? null : { state: REFUND_STATES[f.state] ?? String(f.state), refundReceipt: f.refundReceipt },
          doubleCharged: false,
        }
      }),
    )
    // the same fee for the same student and semester collected more than once, and not refunded
    for (const r of rows) {
      if (!r.record || r.refund) continue
      const rec = r.record
      r.doubleCharged = rows.some(
        o => o !== r && !o.refund && o.feeType === r.feeType && o.record?.nim === rec.nim && o.record.semester === rec.semester,
      )
    }
    return rows.filter(r => (!filter.nim || r.record?.nim === filter.nim) && (!filter.semester || r.record?.semester === filter.semester))
  }

  return { notify, book, ledger: ledgerView, close: () => db.close() }
}

export type Payments = ReturnType<typeof createPayments>

/** The bank's callback; mounted BEFORE the portal token check, it authenticates with its own HMAC signature. */
export function mountBankCallback(app: Hono, payments: Payments) {
  app.post('/payments/notify', async c => c.json(await payments.notify(await c.req.text(), c.req.header(SIGNATURE_HEADER))))
}

/** Portal routes: the ledger for staff and government, a student's own rows, manual booking for admins. */
export function mountPayments(app: Hono, payments: Payments, may: ReturnType<typeof guards>) {
  app.get('/payments', async c => {
    const semester = c.req.query('semester') ? Number(c.req.query('semester')) : undefined
    const nim = c.req.query('nim') || undefined
    try {
      may.staffOrGovernment(c)
    } catch (e) {
      if (!nim) throw e
      may.staffOrStudent(c, nim)
    }
    return c.json(await payments.ledger({ nim, semester }))
  })
  app.post('/payments/:receipt/book', async c => {
    may.admin(c)
    return c.json(await payments.book(c.req.param('receipt')))
  })
}

export function paymentsFromEnv(env: NodeJS.ProcessEnv): PaymentsOptions {
  const bankCallbackSecret = env.BANK_CALLBACK_SECRET?.trim() || undefined
  if (!bankCallbackSecret)
    console.warn(
      'PERINGATAN: BANK_CALLBACK_SECRET belum di-set; notifikasi bank diterima tanpa tanda tangan (hanya untuk jaringan internal)',
    )
  return { bankCallbackSecret, autoBook: env.AUTO_BOOK !== '0' }
}

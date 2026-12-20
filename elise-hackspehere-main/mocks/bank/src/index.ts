// Mock core banking of the partner bank. Simulation only.
// Virtual-account payments by students, payouts ordered by Puslapdik (UKT to the campus account, living allowance to
// the student's account) and refunds. Every settlement gets a random 32-byte `ref`, returned to the payer and carried
// in the event feed the bank's gateway consumes (GET /events, plus an optional webhook ping).
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'

export const PAYERS = ['MAHASISWA', 'KIP'] as const
export type Payer = (typeof PAYERS)[number]
export const FEE_TYPES = ['UKT', 'SPI_IPI', 'WISUDA', 'KKN', 'DENDA', 'LAINNYA'] as const
export type FeeType = (typeof FEE_TYPES)[number]
export type SettlementKind = 'PAYMENT' | 'TRANSFER' | 'REFUND'

/** One settled movement. PAYMENT: into a campus account. TRANSFER: to a student. REFUND: back to the original payer. */
export type Settlement = {
  id: number
  kind: SettlementKind
  program: string
  nim: string
  semester: number
  /** PAYMENT: who paid; REFUND: the payer being refunded */
  payer: Payer | null
  feeType: FeeType | null
  golongan: number | null
  /** what the bank booked for this settlement (rupiah) */
  amount: number
  /** unix seconds */
  at: number
  ref: `0x${string}`
  refundOf: number | null
  /** remark given by the ordering party (a payout carries the fund disbursement it pays) */
  memo: Record<string, unknown> | null
}

/** A line on a student's account statement: what the bank booked and what actually arrived. */
export type Credit = { id: number; settlementId: number; kind: SettlementKind; ref: string; booked: number; credited: number; at: number }

/** API clients and what each may do. A client is identified by its own key (header x-api-key). */
export const CLIENT_RIGHTS = { gateway: ['events', 'refunds'], puslapdik: ['payouts'], pemprov: ['payouts'] } as const
export type ClientName = keyof typeof CLIENT_RIGHTS
type Right = (typeof CLIENT_RIGHTS)[ClientName][number]

export type Config = {
  dbPath: string
  /** key per client; empty = every route open (local development only) */
  clients?: Partial<Record<ClientName, string>>
  /** POST {id} here after every new settlement; the gateway then reads /events */
  webhookUrl?: string
  /** Test only: enables POST /__test/skim. Never set outside tests. */
  allowTestHooks?: boolean
  now?: () => number
}

type Row = Record<string, unknown>
const newRef = () => `0x${randomBytes(32).toString('hex')}` as const

function open(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists settlements(
      id integer primary key autoincrement, kind text not null, program text not null, nim text not null,
      semester integer not null, payer text, fee_type text, golongan integer, amount integer not null, at integer not null,
      ref text not null unique, refund_of integer unique, memo text, idempotency_key text unique);
    create table if not exists credits(
      id integer primary key autoincrement, account text not null, settlement_id integer not null, kind text not null,
      ref text not null, booked integer not null, credited integer not null, at integer not null);`)
  return db
}

const toSettlement = (r: Row): Settlement => ({
  id: Number(r.id),
  kind: r.kind as SettlementKind,
  program: String(r.program),
  nim: String(r.nim),
  semester: Number(r.semester),
  payer: (r.payer as Payer | null) ?? null,
  feeType: (r.fee_type as FeeType | null) ?? null,
  golongan: r.golongan === null ? null : Number(r.golongan),
  amount: Number(r.amount),
  at: Number(r.at),
  ref: r.ref as `0x${string}`,
  refundOf: r.refund_of === null ? null : Number(r.refund_of),
  memo: r.memo ? (JSON.parse(String(r.memo)) as Record<string, unknown>) : null,
})

class BankError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409
  constructor(status: 400 | 401 | 403 | 404 | 409, message: string) {
    super(message)
    this.status = status
  }
}
const bad = (m: string) => new BankError(400, m)

const str = (v: unknown, name: string) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 100) throw bad(`${name} wajib`)
  return v.trim()
}
const int = (v: unknown, name: string, min: number, max: number) => {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw bad(`${name} tidak valid`)
  return v as number
}
const amountOf = (v: unknown, name = 'amount') => int(v, name, 1, 1e15)
const golonganOf = (v: unknown) => (v === undefined || v === null ? null : int(v, 'golongan', 0, 255))
const keyOf = (v: unknown) => (v === undefined || v === null ? null : str(v, 'idempotencyKey'))
const memoOf = (v: unknown) => {
  if (v === undefined || v === null) return null
  if (typeof v !== 'object' || Array.isArray(v)) throw bad('memo harus objek')
  const text = JSON.stringify(v)
  if (text.length > 2000) throw bad('memo terlalu panjang')
  return text
}

export function createBank(config: Config) {
  const db = open(config.dbPath)
  const now = config.now ?? (() => Math.floor(Date.now() / 1000))
  const skims = new Map<string, number>() // nim → amount held back from the next credit (test hook)
  let webhook = config.webhookUrl

  const byId = (id: number) => {
    const r = db.prepare('select * from settlements where id = ?').get(id)
    return r ? toSettlement(r) : undefined
  }
  const byKey = (key: string) => {
    const r = db.prepare('select * from settlements where idempotency_key = ?').get(key)
    return r ? toSettlement(r) : undefined
  }

  function ping(id: number) {
    if (!webhook) return
    fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => undefined)
  }

  function insert(s: Omit<Settlement, 'id' | 'ref' | 'at'>, key: string | null): Settlement {
    const res = db
      .prepare(`insert into settlements(kind, program, nim, semester, payer, fee_type, golongan, amount, at, ref, refund_of, memo, idempotency_key)
                values (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        s.kind,
        s.program,
        s.nim,
        s.semester,
        s.payer,
        s.feeType,
        s.golongan,
        s.amount,
        now(),
        newRef(),
        s.refundOf,
        s.memo ? JSON.stringify(s.memo) : null,
        key,
      )
    return byId(Number(res.lastInsertRowid)) as Settlement
  }

  function credit(account: string, s: Settlement, nim: string | null) {
    const skim = nim ? Math.min(skims.get(nim) ?? 0, s.amount) : 0
    if (nim) skims.delete(nim)
    db.prepare('insert into credits(account, settlement_id, kind, ref, booked, credited, at) values (?,?,?,?,?,?,?)').run(
      account,
      s.id,
      s.kind,
      s.ref,
      s.amount,
      s.amount - skim,
      s.at,
    )
  }

  /** A student pays a bill through its virtual account. */
  function pay(b: Row) {
    const feeType = b.feeType ?? 'UKT'
    if (!FEE_TYPES.includes(feeType as FeeType)) throw bad('feeType tidak dikenal')
    const s = insert(
      {
        kind: 'PAYMENT',
        program: str(b.program, 'program'),
        nim: str(b.nim, 'nim'),
        semester: int(b.semester, 'semester', 1, 0xffffffff),
        payer: 'MAHASISWA',
        feeType: feeType as FeeType,
        golongan: golonganOf(b.golongan),
        amount: amountOf(b.amount),
        refundOf: null,
        memo: null,
      },
      null,
    )
    ping(s.id)
    return s
  }

  /**
   * Puslapdik orders a payout: UKT into the campus account (a PAYMENT with payer KIP) and, when `allowance` > 0, the
   * living allowance to the student's account (a TRANSFER). The same idempotency key returns the same settlements.
   */
  function payout(b: Row) {
    const key = keyOf(b.idempotencyKey)
    if (key) {
      const payment = byKey(key)
      if (payment) return { payment, transfer: byKey(`${key}#transfer`) ?? null }
    }
    const base = { program: str(b.program, 'program'), nim: str(b.nim, 'nim'), semester: int(b.semester, 'semester', 1, 0xffffffff) }
    const ukt = amountOf(b.ukt, 'ukt')
    const allowance = b.allowance === undefined || b.allowance === 0 ? 0 : amountOf(b.allowance, 'allowance')
    const memoText = memoOf(b.memo)
    const memo = memoText ? (JSON.parse(memoText) as Record<string, unknown>) : null
    db.exec('begin')
    let payment: Settlement
    let transfer: Settlement | null = null
    try {
      payment = insert(
        { ...base, kind: 'PAYMENT', payer: 'KIP', feeType: 'UKT', golongan: golonganOf(b.golongan), amount: ukt, refundOf: null, memo },
        key,
      )
      if (allowance > 0) {
        transfer = insert(
          { ...base, kind: 'TRANSFER', payer: 'KIP', feeType: null, golongan: null, amount: allowance, refundOf: null, memo },
          key ? `${key}#transfer` : null,
        )
        credit(`student:${base.nim}`, transfer, base.nim)
      }
      db.exec('commit')
    } catch (e) {
      db.exec('rollback')
      throw e
    }
    ping(payment.id)
    if (transfer) ping(transfer.id)
    return { payment, transfer }
  }

  /** Refund (part of) a PAYMENT to whoever paid it; at most one refund per payment. */
  function refund(b: Row) {
    const key = keyOf(b.idempotencyKey)
    if (key) {
      const done = byKey(key)
      if (done) return done
    }
    const original = byId(int(b.settlementId, 'settlementId', 1, Number.MAX_SAFE_INTEGER))
    if (original?.kind !== 'PAYMENT') throw new BankError(404, 'Pembayaran tidak ditemukan')
    if (db.prepare('select 1 from settlements where refund_of = ?').get(original.id))
      throw new BankError(409, 'Pembayaran ini sudah direfund')
    const amount = b.amount === undefined ? original.amount : amountOf(b.amount)
    if (amount > original.amount) throw bad('Refund melebihi jumlah pembayaran')
    const s = insert({ ...original, kind: 'REFUND', amount, refundOf: original.id, memo: null }, key)
    credit(
      original.payer === 'MAHASISWA' ? `student:${original.nim}` : 'puslapdik',
      s,
      original.payer === 'MAHASISWA' ? original.nim : null,
    )
    ping(s.id)
    return s
  }

  const events = (after: number, limit = 500) =>
    db.prepare('select * from settlements where id > ? order by id limit ?').all(after, limit).map(toSettlement)

  const statement = (nim: string): Credit[] =>
    db
      .prepare('select * from credits where account = ? order by id')
      .all(`student:${nim}`)
      .map(r => ({
        id: Number(r.id),
        settlementId: Number(r.settlement_id),
        kind: r.kind as SettlementKind,
        ref: String(r.ref),
        booked: Number(r.booked),
        credited: Number(r.credited),
        at: Number(r.at),
      }))

  return {
    pay,
    payout,
    refund,
    events,
    statement,
    settlement: byId,
    /** Test hook: the next credit to this student arrives `amount` short (a deduction somewhere along the way). */
    skim: (nim: string, amount: number) => skims.set(nim, amount),
    setWebhook: (url: string | undefined) => {
      webhook = url
    },
    close: () => db.close(),
  }
}

export type Bank = ReturnType<typeof createBank>

function sameKey(given: string, expected: string) {
  const [x, y] = [Buffer.from(given), Buffer.from(expected)]
  return x.length === y.length && timingSafeEqual(x, y)
}

export function createApp(config: Config) {
  const bank = createBank(config)
  const clients = Object.entries(config.clients ?? {}).filter(([, k]) => typeof k === 'string' && k.length > 0) as [ClientName, string][]
  const app = new Hono()

  function allow(c: Context, right: Right) {
    if (!clients.length) return
    const key = c.req.header('x-api-key') ?? ''
    const client = clients.find(([, k]) => sameKey(key, k))?.[0]
    if (!client) throw new BankError(401, 'Kunci API tidak valid')
    if (!(CLIENT_RIGHTS[client] as readonly string[]).includes(right)) throw new BankError(403, 'Klien ini tidak berhak untuk aksi ini')
  }
  const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Row

  app.onError((e, c) => c.json({ error: e.message }, e instanceof BankError ? e.status : 500))
  app.get('/health', c => c.json({ ok: true }))
  app.post('/va/payments', async c => c.json(bank.pay(await body(c)), 201))
  app.post('/payouts', async c => {
    allow(c, 'payouts')
    return c.json(bank.payout(await body(c)), 201)
  })
  app.post('/refunds', async c => {
    allow(c, 'refunds')
    return c.json(bank.refund(await body(c)), 201)
  })
  app.get('/events', c => {
    allow(c, 'events')
    const after = Number(c.req.query('after') ?? 0)
    return c.json(bank.events(Number.isInteger(after) && after >= 0 ? after : 0))
  })
  app.get('/accounts/students/:nim/statement', c => c.json(bank.statement(c.req.param('nim'))))

  if (config.allowTestHooks) {
    app.post('/__test/skim', async c => {
      const b = await body(c)
      bank.skim(str(b.nim, 'nim'), amountOf(b.amount))
      return c.json({ ok: true })
    })
  }

  return { app, bank, close: () => bank.close() }
}

/** BANK_CLIENTS: `gateway=<key>,puslapdik=<key>` (separated by , ; or newline). */
export function parseClients(raw: string | undefined): Partial<Record<ClientName, string>> {
  const out: Partial<Record<ClientName, string>> = {}
  for (const pair of (raw ?? '').split(/[,;\n]/)) {
    const i = pair.indexOf('=')
    const name = pair.slice(0, i).trim()
    const key = pair.slice(i + 1).trim()
    if (i > 0 && key && name in CLIENT_RIGHTS) out[name as ClientName] = key
  }
  return out
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return {
    dbPath: join(env.DATA_DIR ?? '.data', 'bank.db'),
    clients: parseClients(env.BANK_CLIENTS),
    webhookUrl: env.BANK_WEBHOOK_URL?.trim() || undefined,
    allowTestHooks: env.BANK_ALLOW_TEST_HOOKS === '1',
    port: Number(env.PORT ?? 4103),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  if (!Object.keys(config.clients ?? {}).length)
    console.warn('PERINGATAN: BANK_CLIENTS belum di-set; semua endpoint bank terbuka (hanya untuk pengembangan lokal)')
  if (config.allowTestHooks) console.warn('PERINGATAN: BANK_ALLOW_TEST_HOOKS=1, hook pemotongan dana aktif (khusus uji)')
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`mock bank di http://${i.address}:${i.port}`),
  )
}

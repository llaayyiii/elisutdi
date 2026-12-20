// Gateway state (node:sqlite). Every bank settlement is stored with its receipt hash BEFORE PaymentLedger.settle is
// sent, and a refund request with its salt BEFORE the bank is asked to refund, so a crash never loses what a
// transaction or a recipient needs.
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'
import type { Flag } from './checks.ts'

export const randomHex32 = () => `0x${randomBytes(32).toString('hex')}` as Hex

/** pending → settled | failed; TRANSFER rows are kept for the record only (state 'info'). */
export type SettlementState = 'pending' | 'settled' | 'failed' | 'rejected' | 'info'
/** whether the campus has been told (and has booked): pending → notified; 'none' without a campus endpoint */
export type CampusState = 'pending' | 'notified' | 'none'
/** EducationFund.settle for a payout that names a fund disbursement */
export type FundState = 'pending' | 'settled' | 'failed'

export type Settlement = {
  bank_id: number
  kind: 'PAYMENT' | 'TRANSFER' | 'REFUND'
  program: string
  nim: string
  semester: number
  payer: string | null
  fee_type: string | null
  golongan: number | null
  amount: number
  at: number
  ref: Hex
  refund_of: number | null
  memo: string | null
  receipt: Hex | null
  state: SettlementState
  tx: Hex | null
  error: string | null
  campus_state: CampusState | null
  campus_error: string | null
  fund_state: FundState | null
  fund_tx: Hex | null
  fund_error: string | null
  created_at: string
  updated_at: string
}

export type RefundState = 'requested' | 'recording' | 'recorded' | 'failed'
export type Refund = {
  receipt: Hex
  program: string
  payment_bank_id: number
  recipient: Hex
  salt: Hex
  requested_amount: number
  refund_bank_id: number | null
  refund_receipt: Hex | null
  amount: number | null
  amount_hash: Hex | null
  state: RefundState
  tx: Hex | null
  error: string | null
  created_at: string
  updated_at: string
}

export type FlagRow = {
  id: number
  receipt: Hex
  program: string
  nim: string
  semester: number
  kind: Flag['kind']
  detail: string
  created_at: string
}

export function openStore(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'bank-gateway.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists meta(key text primary key, value text not null);
    create table if not exists settlements(
      bank_id integer primary key, kind text not null, program text not null, nim text not null, semester integer not null,
      payer text, fee_type text, golongan integer, amount integer not null, at integer not null, ref text not null, refund_of integer,
      memo text, receipt text unique, state text not null, tx text, error text, campus_state text, campus_error text,
      fund_state text, fund_tx text, fund_error text, created_at text not null, updated_at text not null);
    create table if not exists flags(
      id integer primary key autoincrement, receipt text not null, program text not null, nim text not null, semester integer not null,
      kind text not null, detail text not null, created_at text not null, unique(receipt, kind));
    create table if not exists refunds(
      receipt text primary key, program text not null, payment_bank_id integer not null unique, recipient text not null, salt text not null,
      requested_amount integer not null, refund_bank_id integer unique, refund_receipt text, amount integer, amount_hash text,
      state text not null, tx text, error text, created_at text not null, updated_at text not null);`)
  const now = () => new Date().toISOString()

  return {
    cursor: () => Number((db.prepare("select value from meta where key = 'cursor'").get()?.value as string | undefined) ?? 0),

    /** Stores a bank settlement and advances the feed cursor in one transaction. */
    addSettlement(s: Omit<Settlement, 'tx' | 'error' | 'campus_error' | 'fund_tx' | 'fund_error' | 'created_at' | 'updated_at'>) {
      const t = now()
      db.exec('begin')
      try {
        db.prepare(`insert or ignore into settlements(bank_id, kind, program, nim, semester, payer, fee_type, golongan, amount, at, ref, refund_of, memo,
                    receipt, state, campus_state, fund_state, created_at, updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          s.bank_id,
          s.kind,
          s.program,
          s.nim,
          s.semester,
          s.payer,
          s.fee_type,
          s.golongan,
          s.amount,
          s.at,
          s.ref,
          s.refund_of,
          s.memo,
          s.receipt,
          s.state,
          s.campus_state,
          s.fund_state,
          t,
          t,
        )
        db.prepare("insert into meta values ('cursor', ?) on conflict(key) do update set value = excluded.value").run(String(s.bank_id))
        db.exec('commit')
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    },

    update(
      bankId: number,
      fields: Partial<
        Pick<Settlement, 'state' | 'tx' | 'error' | 'campus_state' | 'campus_error' | 'fund_state' | 'fund_tx' | 'fund_error'>
      >,
    ) {
      const keys = Object.keys(fields) as (keyof typeof fields)[]
      if (!keys.length) return
      db.prepare(`update settlements set ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? where bank_id = ?`).run(
        ...keys.map(k => fields[k] ?? null),
        now(),
        bankId,
      )
    },

    settlement: (bankId: number) => db.prepare('select * from settlements where bank_id = ?').get(bankId) as Settlement | undefined,
    byReceipt: (receipt: Hex) => db.prepare('select * from settlements where receipt = ?').get(receipt) as Settlement | undefined,
    pendingPayments: () =>
      db.prepare("select * from settlements where kind = 'PAYMENT' and state = 'pending' order by bank_id").all() as Settlement[],
    unnotified: () =>
      db.prepare("select * from settlements where state = 'settled' and campus_state = 'pending' order by bank_id").all() as Settlement[],
    unfunded: () =>
      db.prepare("select * from settlements where state = 'settled' and fund_state = 'pending' order by bank_id").all() as Settlement[],
    /** Payments of the same student and semester, to spot a double charge. */
    paymentsOf: (program: string, nim: string, semester: number) =>
      db
        .prepare(
          "select * from settlements where kind = 'PAYMENT' and state in ('pending','settled') and program = ? and nim = ? and semester = ?",
        )
        .all(program, nim, semester) as Settlement[],
    settlements(filter: { program?: string; nim?: string } = {}) {
      const rows = db.prepare('select * from settlements order by bank_id desc').all() as Settlement[]
      return rows.filter(r => (!filter.program || r.program === filter.program) && (!filter.nim || r.nim === filter.nim))
    },

    addFlag(s: Pick<Settlement, 'receipt' | 'program' | 'nim' | 'semester'>, f: Flag) {
      db.prepare('insert or ignore into flags(receipt, program, nim, semester, kind, detail, created_at) values (?,?,?,?,?,?,?)').run(
        s.receipt,
        s.program,
        s.nim,
        s.semester,
        f.kind,
        JSON.stringify(f.detail),
        now(),
      )
    },
    flags(filter: { program?: string; receipt?: Hex } = {}) {
      const rows = db.prepare('select * from flags order by id').all() as FlagRow[]
      return rows.filter(r => (!filter.program || r.program === filter.program) && (!filter.receipt || r.receipt === filter.receipt))
    },

    addRefund(r: Pick<Refund, 'receipt' | 'program' | 'payment_bank_id' | 'recipient' | 'salt' | 'requested_amount'>) {
      const t = now()
      db.prepare(`insert into refunds(receipt, program, payment_bank_id, recipient, salt, requested_amount, state, created_at, updated_at)
                  values (?,?,?,?,?,?,'requested',?,?)`).run(
        r.receipt,
        r.program,
        r.payment_bank_id,
        r.recipient,
        r.salt,
        r.requested_amount,
        t,
        t,
      )
    },
    updateRefund(
      receipt: Hex,
      fields: Partial<Pick<Refund, 'refund_bank_id' | 'refund_receipt' | 'amount' | 'amount_hash' | 'state' | 'tx' | 'error'>>,
    ) {
      const keys = Object.keys(fields) as (keyof typeof fields)[]
      if (!keys.length) return
      db.prepare(`update refunds set ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? where receipt = ?`).run(
        ...keys.map(k => fields[k] ?? null),
        now(),
        receipt,
      )
    },
    refund: (receipt: Hex) => db.prepare('select * from refunds where receipt = ?').get(receipt) as Refund | undefined,
    /** Every refund request with the paying student, newest first. */
    refunds: () =>
      db
        .prepare(
          `select r.*, s.nim as nim, s.semester as semester, s.fee_type as fee_type from refunds r
           join settlements s on s.bank_id = r.payment_bank_id order by r.created_at desc`,
        )
        .all() as (Refund & { nim: string; semester: number; fee_type: string | null })[],
    refundForPayment: (bankId: number) => db.prepare('select * from refunds where payment_bank_id = ?').get(bankId) as Refund | undefined,
    refundsToRecord: () =>
      db
        .prepare("select * from refunds where state in ('requested','recording') and refund_bank_id is not null order by created_at")
        .all() as Refund[],
    isRefunded: (bankId: number) => !!db.prepare("select 1 from refunds where payment_bank_id = ? and state = 'recorded'").get(bankId),

    close: () => db.close(),
  }
}

export type Store = ReturnType<typeof openStore>

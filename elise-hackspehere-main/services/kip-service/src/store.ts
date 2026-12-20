// Puslapdik state (node:sqlite): funds, batches and one row per student checked. A row's salt and amount commitment
// are written BEFORE EducationFund.authorize is sent, its cancel reason before cancel, and its payout key before the
// bank is asked to pay, so a crash never loses what the student or a retry needs.
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'
import type { Result } from './eligibility.ts'

export const randomHex32 = () => `0x${randomBytes(32).toString('hex')}` as Hex

export type Fund = {
  fund_id: Hex
  code: string
  name: string
  name_hash: Hex
  state: 'creating' | 'created' | 'failed'
  tx: Hex | null
  error: string | null
  created_at: string
}

/**
 * held: DITAHAN at check time. eligible: LULUS, not yet authorized. authorizing → authorized → paying → paid
 * (bank accepted the payout). cancelling → cancelled. failed: a transaction reverted (see error).
 */
export type ItemState = 'held' | 'eligible' | 'authorizing' | 'authorized' | 'cancelling' | 'cancelled' | 'paying' | 'paid' | 'failed'
export type Item = {
  id: number
  batch_id: number
  fund_id: Hex
  semester: number
  nim: string
  wallet: Hex
  golongan: number
  allowance: number
  program: string | null
  result: Result
  reason: string
  nim_hash: Hex | null
  record: string | null // JSON GradeRecord from the agreed report
  proof: string | null // JSON Hex[]
  salt: Hex | null
  amount_hash: Hex | null
  state: ItemState
  authorize_tx: Hex | null
  cancel_reason: string | null
  cancel_tx: Hex | null
  payout_key: string | null
  payout: string | null // JSON bank response
  error: string | null
  created_at: string
  updated_at: string
}

/** States in which a student already holds this fund's authorization for the semester. */
export const ACTIVE: ItemState[] = ['authorizing', 'authorized', 'cancelling', 'paying', 'paid']

export function openStore(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'kip.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists funds(fund_id text primary key, code text not null unique, name text not null, name_hash text not null,
      state text not null, tx text, error text, created_at text not null);
    create table if not exists batches(id integer primary key autoincrement, fund_id text not null, semester integer not null, created_at text not null);
    create table if not exists items(
      id integer primary key autoincrement, batch_id integer not null, fund_id text not null, semester integer not null, nim text not null,
      wallet text not null, golongan integer not null, allowance integer not null, program text, result text not null, reason text not null,
      nim_hash text, record text, proof text, salt text, amount_hash text, state text not null, authorize_tx text, cancel_reason text,
      cancel_tx text, payout_key text unique, payout text, error text, created_at text not null, updated_at text not null);`)
  const now = () => new Date().toISOString()

  return {
    addFund(f: Pick<Fund, 'fund_id' | 'code' | 'name' | 'name_hash'>) {
      db.prepare("insert into funds(fund_id, code, name, name_hash, state, created_at) values (?,?,?,?,'creating',?)").run(
        f.fund_id,
        f.code,
        f.name,
        f.name_hash,
        now(),
      )
    },
    setFund(fundId: Hex, state: Fund['state'], extra: { tx?: Hex; error?: string | null } = {}) {
      db.prepare('update funds set state = ?, tx = coalesce(?, tx), error = ? where fund_id = ?').run(
        state,
        extra.tx ?? null,
        extra.error ?? null,
        fundId,
      )
    },
    fund: (fundId: string) => db.prepare('select * from funds where fund_id = ?').get(fundId) as Fund | undefined,
    funds: () => db.prepare('select * from funds order by created_at').all() as Fund[],

    addBatch(fundId: Hex, semester: number) {
      return Number(
        db.prepare('insert into batches(fund_id, semester, created_at) values (?,?,?)').run(fundId, semester, now()).lastInsertRowid,
      )
    },
    /** Every batch, newest first, with its fund and the count of rows per local state. */
    batches: () =>
      db
        .prepare(
          `select b.id, b.fund_id, b.semester, b.created_at, f.code as fund_code, f.name as fund_name,
             count(i.id) as total, sum(i.result = 'LULUS') as eligible, sum(i.result = 'DITAHAN') as held,
             sum(i.state in ('authorizing','authorized')) as authorized, sum(i.state in ('paying','paid')) as paid,
             sum(i.state in ('cancelling','cancelled')) as cancelled, sum(i.state = 'failed') as failed
           from batches b left join funds f on f.fund_id = b.fund_id left join items i on i.batch_id = b.id
           group by b.id order by b.id desc`,
        )
        .all() as {
        id: number
        fund_id: Hex
        semester: number
        created_at: string
        fund_code: string | null
        fund_name: string | null
        total: number
        eligible: number | null
        held: number | null
        authorized: number | null
        paid: number | null
        cancelled: number | null
        failed: number | null
      }[],
    batch: (id: number) =>
      db.prepare('select * from batches where id = ?').get(id) as
        | { id: number; fund_id: Hex; semester: number; created_at: string }
        | undefined,

    addItem(
      i: Pick<
        Item,
        | 'batch_id'
        | 'fund_id'
        | 'semester'
        | 'nim'
        | 'wallet'
        | 'golongan'
        | 'allowance'
        | 'program'
        | 'result'
        | 'reason'
        | 'nim_hash'
        | 'record'
        | 'proof'
        | 'state'
      >,
    ) {
      const t = now()
      return db
        .prepare(`insert into items(batch_id, fund_id, semester, nim, wallet, golongan, allowance, program, result, reason, nim_hash, record, proof, state, created_at, updated_at)
                  values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(
          i.batch_id,
          i.fund_id,
          i.semester,
          i.nim,
          i.wallet,
          i.golongan,
          i.allowance,
          i.program,
          i.result,
          i.reason,
          i.nim_hash,
          i.record,
          i.proof,
          i.state,
          t,
          t,
        ).lastInsertRowid as number
    },
    update(id: number, fields: Partial<Omit<Item, 'id' | 'batch_id' | 'created_at' | 'updated_at'>>) {
      const keys = Object.keys(fields) as (keyof typeof fields)[]
      if (!keys.length) return
      db.prepare(`update items set ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? where id = ?`).run(
        ...keys.map(k => fields[k] ?? null),
        now(),
        id,
      )
    },
    item: (id: number) => db.prepare('select * from items where id = ?').get(id) as Item | undefined,
    items: (batchId: number) => db.prepare('select * from items where batch_id = ? order by id').all(batchId) as Item[],
    /** A student's rows that reached the chain (authorized, paid or cancelled), newest first. */
    ofStudent: (nim: string) =>
      db
        .prepare(
          "select * from items where nim = ? and nim_hash is not null and state not in ('held','eligible','failed') order by id desc",
        )
        .all(nim) as Item[],
    /** The row holding this fund's authorization for a student and semester, if any. */
    active: (fundId: Hex, semester: number, nim: string) =>
      db
        .prepare(
          `select * from items where fund_id = ? and semester = ? and nim = ? and state in (${ACTIVE.map(() => '?').join(',')}) order by id desc`,
        )
        .get(fundId, semester, nim, ...ACTIVE) as Item | undefined,

    close: () => db.close(),
  }
}

export type Store = ReturnType<typeof openStore>

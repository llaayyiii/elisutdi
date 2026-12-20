// Identity relayer state (node:sqlite). What it keeps per binding is only what it relayed: the student (NIM, program),
// the wallet (DID), the salted NIK commitment that is on-chain anyway, and the transactions. Never the NIK, the salt, the
// name or the birth date. Failed registry checks keep only the NIM and the time, to limit retries.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'

/** relaying: row written before setAttributeSigned is sent. active: on-chain. revoking → revoked. failed: reverted. */
export type BindingState = 'relaying' | 'active' | 'revoking' | 'revoked' | 'failed'
export type Binding = {
  id: number
  nim: string
  program: string
  identity: Hex
  commitment: Hex
  state: BindingState
  set_tx: Hex | null
  revoke_tx: Hex | null
  error: string | null
  created_at: string
  updated_at: string
}

export function openStore(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'identity.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists bindings(
      id integer primary key autoincrement, nim text not null, program text not null, identity text not null,
      commitment text not null, state text not null, set_tx text, revoke_tx text, error text,
      created_at text not null, updated_at text not null);
    create table if not exists failed_checks(nim text not null, at integer not null);`)
  const now = () => new Date().toISOString()
  const LIVE = "('relaying', 'active', 'revoking')"

  return {
    path,
    add(b: Pick<Binding, 'nim' | 'program' | 'identity' | 'commitment'>): number {
      const t = now()
      const r = db
        .prepare("insert into bindings(nim, program, identity, commitment, state, created_at, updated_at) values (?,?,?,?,'relaying',?,?)")
        .run(b.nim, b.program, b.identity, b.commitment, t, t)
      return Number(r.lastInsertRowid)
    },
    update(id: number, patch: Partial<Pick<Binding, 'state' | 'set_tx' | 'revoke_tx' | 'error'>>) {
      const keys = Object.keys(patch) as (keyof typeof patch)[]
      if (!keys.length) return
      db.prepare(`update bindings set ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? where id = ?`).run(
        ...keys.map(k => patch[k] ?? null),
        now(),
        id,
      )
    },
    get: (id: number) => db.prepare('select * from bindings where id = ?').get(id) as Binding | undefined,
    /** The student's binding that is on-chain or on its way there. */
    liveOfNim: (nim: string) =>
      db.prepare(`select * from bindings where upper(nim) = upper(?) and state in ${LIVE} order by id desc limit 1`).get(nim) as
        | Binding
        | undefined,
    liveOfIdentity: (identity: string) =>
      db.prepare(`select * from bindings where lower(identity) = lower(?) and state in ${LIVE} order by id desc limit 1`).get(identity) as
        | Binding
        | undefined,
    ofNim: (nim: string) =>
      db.prepare("select * from bindings where upper(nim) = upper(?) and state != 'failed' order by id desc").all(nim) as Binding[],
    /** Per program: students with an active binding, and bindings revoked so far. */
    stats: () =>
      db
        .prepare(
          `select program,
             count(distinct case when state = 'active' then nim end) as active,
             sum(case when state = 'revoked' then 1 else 0 end) as revoked
           from bindings where state in ('active', 'revoked') group by program order by program`,
        )
        .all()
        .map(r => ({ program: String(r.program), active: Number(r.active), revoked: Number(r.revoked) })),
    failure(nim: string, at = Date.now()) {
      db.prepare('insert into failed_checks(nim, at) values (?, ?)').run(nim.toUpperCase(), at)
    },
    failuresSince: (nim: string, since: number) =>
      Number(
        (db.prepare('select count(*) as n from failed_checks where nim = ? and at >= ?').get(nim.toUpperCase(), since) as { n: number }).n,
      ),
    close: () => {
      if (db.isOpen) db.close()
    },
  }
}

export type Store = ReturnType<typeof openStore>

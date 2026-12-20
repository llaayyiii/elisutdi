// Attester-local state (node:sqlite). An attestation row (root, count, seal salt) is written BEFORE attestRoot is
// sent, so the seal can always be revealed later.
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'

export type AttestState = 'sealing' | 'sealed' | 'revealed' | 'superseded' | 'failed'
export type Attestation = {
  id: number
  feeder_id: number
  program: string
  semester: number
  issuer_seal: Hex // the campus seal of the round this answers
  root: Hex
  count: number
  salt: Hex
  seal: Hex
  reason: string
  state: AttestState
  attest_tx: Hex | null
  reveal_tx: Hex | null
  error: string | null
  created_at: string
  updated_at: string
}

export const randomHex32 = () => `0x${randomBytes(32).toString('hex')}` as Hex

export function openStore(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'attester.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists attestations(
    id integer primary key autoincrement, feeder_id integer not null, program text not null, semester integer not null,
    issuer_seal text not null, root text not null, count integer not null, salt text not null, seal text not null,
    reason text not null, state text not null, attest_tx text, reveal_tx text, error text,
    created_at text not null, updated_at text not null)`)
  const now = () => new Date().toISOString()

  return {
    add(a: Pick<Attestation, 'feeder_id' | 'program' | 'semester' | 'issuer_seal' | 'root' | 'count' | 'salt' | 'seal' | 'reason'>) {
      const t = now()
      const res = db
        .prepare(`insert into attestations(feeder_id, program, semester, issuer_seal, root, count, salt, seal, reason, state, created_at, updated_at)
                  values (?,?,?,?,?,?,?,?,?,'sealing',?,?)`)
        .run(a.feeder_id, a.program, a.semester, a.issuer_seal, a.root, a.count, a.salt, a.seal, a.reason, t, t)
      return Number(res.lastInsertRowid)
    },
    setState(id: number, state: AttestState, extra: { attest_tx?: Hex; reveal_tx?: Hex; error?: string } = {}) {
      db.prepare(`update attestations set state = ?, attest_tx = coalesce(?, attest_tx), reveal_tx = coalesce(?, reveal_tx),
                  error = coalesce(?, error), updated_at = ? where id = ?`).run(
        state,
        extra.attest_tx ?? null,
        extra.reveal_tx ?? null,
        extra.error ?? null,
        now(),
        id,
      )
    },
    get: (id: number) => db.prepare('select * from attestations where id = ?').get(id) as Attestation | undefined,
    /** Our newest seal for a program/semester that may still need a reveal. */
    pending: (program: string, semester: number) =>
      db
        .prepare("select * from attestations where program = ? and semester = ? and state in ('sealing','sealed') order by id desc limit 1")
        .get(program, semester) as Attestation | undefined,
    list: () => db.prepare('select * from attestations order by id desc').all() as Attestation[],
    close: () => db.close(),
  }
}

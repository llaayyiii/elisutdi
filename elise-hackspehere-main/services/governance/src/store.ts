// Governance service state (node:sqlite): the written reason behind every proposal and every guardian pause (public by
// design; only their hashes go on-chain), each proposal's plain-language explanation (written once, bound to its call), and a log of what the superadmin did through this service. Proposals,
// approvals and states themselves are never stored here: they are read from the chain.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'

export type Reason = { hash: Hex; reason: string; template: string; created_at: string }
export type PauseReason = { tx: Hex; hash: Hex; reason: string; created_at: string }
export type Explanation = { proposal: number; call_hash: Hex; text: string; origin: 'ai' | 'templat'; created_at: string }
export type Action = { id: number; kind: string; proposal: number | null; login: string; tx: Hex | null; error: string | null; at: string }

export function openStore(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'governance.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    pragma journal_mode = wal;
    create table if not exists reasons(hash text primary key, reason text not null, template text not null, created_at text not null);
    create table if not exists programs(program_id text primary key, code text not null, created_at text not null);
    create table if not exists pause_reasons(tx text primary key, hash text not null, reason text not null, created_at text not null);
    create table if not exists explanations(
      proposal integer primary key, call_hash text not null, text text not null, origin text not null, created_at text not null);
    create table if not exists actions(
      id integer primary key autoincrement, kind text not null, proposal integer, login text not null,
      tx text, error text, at text not null);`)
  const now = () => new Date().toISOString()

  return {
    path,
    /** Kept before the proposal is sent, so the text is never lost even if the service stops right after. */
    addReason(r: { hash: Hex; reason: string; template: string }) {
      db.prepare('insert or ignore into reasons(hash, reason, template, created_at) values (?,?,?,?)').run(
        r.hash,
        r.reason,
        r.template,
        now(),
      )
    },
    reasons: () => db.prepare('select * from reasons order by created_at').all() as Reason[],
    reasonOf: (hash: string) => db.prepare('select * from reasons where lower(hash) = lower(?)').get(hash) as Reason | undefined,
    /** A program code proposed for registration (its keccak256 is the on-chain id). */
    addProgram(p: { code: string; programId: Hex }) {
      db.prepare('insert or ignore into programs(program_id, code, created_at) values (?,?,?)').run(
        p.programId.toLowerCase(),
        p.code,
        now(),
      )
    },
    programs: () =>
      db.prepare('select * from programs order by created_at').all() as { program_id: Hex; code: string; created_at: string }[],
    addPauseReason(p: { tx: Hex; hash: Hex; reason: string }) {
      db.prepare('insert or ignore into pause_reasons(tx, hash, reason, created_at) values (?,?,?,?)').run(p.tx, p.hash, p.reason, now())
    },
    pauseReasons: () => db.prepare('select * from pause_reasons order by created_at').all() as PauseReason[],
    /** Write-once: false when the proposal already has an explanation. */
    addExplanation(e: { proposal: number; callHash: Hex; text: string; origin: 'ai' | 'templat' }) {
      const r = db
        .prepare('insert or ignore into explanations(proposal, call_hash, text, origin, created_at) values (?,?,?,?,?)')
        .run(e.proposal, e.callHash, e.text, e.origin, now())
      return Number(r.changes) === 1
    },
    explanations: () => db.prepare('select * from explanations order by proposal').all() as Explanation[],
    log(a: { kind: string; proposal?: number | null; login: string; tx?: Hex | null; error?: string | null }) {
      db.prepare('insert into actions(kind, proposal, login, tx, error, at) values (?,?,?,?,?,?)').run(
        a.kind,
        a.proposal ?? null,
        a.login,
        a.tx ?? null,
        a.error ?? null,
        now(),
      )
    },
    actions: () => db.prepare('select * from actions order by id').all() as Action[],
    close: () => {
      if (db.isOpen) db.close()
    },
  }
}

export type Store = ReturnType<typeof openStore>

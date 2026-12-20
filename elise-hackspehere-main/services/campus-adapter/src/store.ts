// Campus-local state (node:sqlite): record salts, reports and diplomas. A report row holds the seal salt, root and
// count needed to reveal; it is written BEFORE commitRoot is sent, so a crash can't strand an on-chain round.
// A diploma row (VC + disclosure salts) is likewise written before mint is sent, so a minted token never lacks
// the disclosures its holder needs. A student-card row (claims, signature, field salts, photo) is written before the
// issue transaction for the same reason.
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'

export type ReportState = 'sealing' | 'committed' | 'revealed' | 'superseded' | 'failed'
export type Report = {
  id: number
  program: string
  semester: number
  root: Hex
  count: number
  reason: string
  reason_hash: Hex
  feeder_id: number
  records: string // JSON GradeRecord[] (with salts): what was reported, used for proofs
  seal: Hex
  seal_salt: Hex
  state: ReportState
  commit_tx: Hex | null
  reveal_tx: Hex | null
  error: string | null
  created_at: string
  updated_at: string
}

export type DiplomaState = 'minting' | 'issued' | 'failed'
export type Diploma = {
  id: number
  program: string
  nim: string
  holder: Hex
  semester: number
  vc_hash: Hex
  vc: string // JSON DiplomaVC (signed)
  disclosures: string // JSON CourseDisclosure[] (with salts): the holder's selective-disclosure material
  graduation: string // JSON GraduationProof
  state: DiplomaState
  token_id: number | null
  mint_tx: Hex | null
  revoked_reason: string | null
  revoke_tx: Hex | null
  error: string | null
  created_at: string
  updated_at: string
}

export type CardRowState = 'issuing' | 'issued' | 'failed'
export type CardRow = {
  id: number
  program: string
  nim: string
  holder: Hex
  card_hash: Hex
  claims: string // JSON StudentCardClaims (signed)
  signature: Hex
  disclosures: string // JSON CardDisclosure[] (with salts): the holder's selective-disclosure material
  photo: string // data: URL of the pas foto the `foto` digest covers
  semester: number
  valid_until: number
  state: CardRowState
  card_id: number | null
  issue_tx: Hex | null
  renew_tx: Hex | null
  revoked_reason: string | null
  revoke_tx: Hex | null
  replaced_by: number | null
  error: string | null
  created_at: string
  updated_at: string
}

export const randomHex32 = () => `0x${randomBytes(32).toString('hex')}` as Hex
export const randomHex16 = () => `0x${randomBytes(16).toString('hex')}` as Hex

export function openStore(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'campus.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists salts(program text not null, semester integer not null, nim text not null, salt text not null,
      primary key(program, semester, nim));
    create table if not exists reports(
      id integer primary key autoincrement, program text not null, semester integer not null,
      root text not null, count integer not null, reason text not null, reason_hash text not null, feeder_id integer not null,
      records text not null, seal text not null, seal_salt text not null, state text not null,
      commit_tx text, reveal_tx text, error text, created_at text not null, updated_at text not null);
    create table if not exists diplomas(
      id integer primary key autoincrement, program text not null, nim text not null, holder text not null, semester integer not null,
      vc_hash text not null unique, vc text not null, disclosures text not null, graduation text not null, state text not null,
      token_id integer, mint_tx text, revoked_reason text, revoke_tx text, error text, created_at text not null, updated_at text not null);
    create table if not exists cards(
      id integer primary key autoincrement, program text not null, nim text not null, holder text not null,
      card_hash text not null unique, claims text not null, signature text not null, disclosures text not null, photo text not null,
      semester integer not null, valid_until integer not null, state text not null, card_id integer, issue_tx text, renew_tx text,
      revoked_reason text, revoke_tx text, replaced_by integer, error text, created_at text not null, updated_at text not null);`)
  const now = () => new Date().toISOString()

  return {
    /** Created once per student per semester and reused for every revision. */
    saltFor(program: string, semester: number, nim: string): Hex {
      const row = db.prepare('select salt from salts where program = ? and semester = ? and nim = ?').get(program, semester, nim)
      if (row) return row.salt as Hex
      const salt = randomHex32()
      db.prepare('insert into salts values (?,?,?,?)').run(program, semester, nim, salt)
      return salt
    },

    addReport(
      r: Pick<
        Report,
        'program' | 'semester' | 'root' | 'count' | 'reason' | 'reason_hash' | 'feeder_id' | 'records' | 'seal' | 'seal_salt'
      >,
    ) {
      const t = now()
      const res = db
        .prepare(`insert into reports(program, semester, root, count, reason, reason_hash, feeder_id, records, seal, seal_salt, state, created_at, updated_at)
                  values (?,?,?,?,?,?,?,?,?,?,'sealing',?,?)`)
        .run(r.program, r.semester, r.root, r.count, r.reason, r.reason_hash, r.feeder_id, r.records, r.seal, r.seal_salt, t, t)
      return Number(res.lastInsertRowid)
    },

    setState(id: number, state: ReportState, extra: { commit_tx?: Hex; reveal_tx?: Hex; error?: string } = {}) {
      db.prepare(`update reports set state = ?, commit_tx = coalesce(?, commit_tx), reveal_tx = coalesce(?, reveal_tx),
                  error = coalesce(?, error), updated_at = ? where id = ?`).run(
        state,
        extra.commit_tx ?? null,
        extra.reveal_tx ?? null,
        extra.error ?? null,
        now(),
        id,
      )
    },

    get: (id: number) => db.prepare('select * from reports where id = ?').get(id) as Report | undefined,

    /** Newest first; failed attempts (commit never sent or reverted) excluded unless asked for. */
    reports(program: string, semester: number, withFailed = false) {
      const rows = db
        .prepare('select * from reports where program = ? and semester = ? order by id desc')
        .all(program, semester) as Report[]
      return withFailed ? rows : rows.filter(r => r.state !== 'failed')
    },

    /** Rows whose seal may still be waiting for a reveal. */
    pending: (program: string) =>
      db.prepare("select * from reports where program = ? and state in ('sealing','committed') order by id").all(program) as Report[],

    addDiploma(d: Pick<Diploma, 'program' | 'nim' | 'holder' | 'semester' | 'vc_hash' | 'vc' | 'disclosures' | 'graduation'>) {
      const t = now()
      const res = db
        .prepare(`insert into diplomas(program, nim, holder, semester, vc_hash, vc, disclosures, graduation, state, created_at, updated_at)
                  values (?,?,?,?,?,?,?,?,'minting',?,?)`)
        .run(d.program, d.nim, d.holder, d.semester, d.vc_hash, d.vc, d.disclosures, d.graduation, t, t)
      return Number(res.lastInsertRowid)
    },

    setMinted(id: number, tokenId: number, tx: Hex | null) {
      db.prepare("update diplomas set state = 'issued', token_id = ?, mint_tx = ?, updated_at = ? where id = ?").run(tokenId, tx, now(), id)
    },

    setMintFailed(id: number, error: string) {
      db.prepare("update diplomas set state = 'failed', error = ?, updated_at = ? where id = ?").run(error, now(), id)
    },

    setRevoked(id: number, reason: string, tx: Hex) {
      db.prepare('update diplomas set revoked_reason = ?, revoke_tx = ?, updated_at = ? where id = ?').run(reason, tx, now(), id)
    },

    diplomaByToken: (program: string, tokenId: number) =>
      db.prepare("select * from diplomas where program = ? and token_id = ? and state = 'issued'").get(program, tokenId) as
        | Diploma
        | undefined,

    /** Minted diplomas of a program (optionally one student's), newest first. */
    issuedDiplomas: (program: string, nim?: string) =>
      (nim === undefined
        ? db.prepare("select * from diplomas where program = ? and state = 'issued' order by id desc").all(program)
        : db
            .prepare("select * from diplomas where program = ? and nim = ? and state = 'issued' order by id desc")
            .all(program, nim)) as Diploma[],

    /** The student's diploma that is minted and not revoked, or still being minted. */
    activeDiploma: (program: string, nim: string) =>
      db
        .prepare(
          "select * from diplomas where program = ? and nim = ? and state in ('minting','issued') and revoked_reason is null order by id desc",
        )
        .get(program, nim) as Diploma | undefined,

    addCard(
      c: Pick<
        CardRow,
        'program' | 'nim' | 'holder' | 'card_hash' | 'claims' | 'signature' | 'disclosures' | 'photo' | 'semester' | 'valid_until'
      >,
    ) {
      const t = now()
      const res = db
        .prepare(`insert into cards(program, nim, holder, card_hash, claims, signature, disclosures, photo, semester, valid_until, state, created_at, updated_at)
                  values (?,?,?,?,?,?,?,?,?,?,'issuing',?,?)`)
        .run(c.program, c.nim, c.holder, c.card_hash, c.claims, c.signature, c.disclosures, c.photo, c.semester, c.valid_until, t, t)
      return Number(res.lastInsertRowid)
    },

    setCardIssued(id: number, cardId: number, tx: Hex | null) {
      db.prepare("update cards set state = 'issued', card_id = ?, issue_tx = ?, updated_at = ? where id = ?").run(cardId, tx, now(), id)
    },

    setCardFailed(id: number, error: string) {
      db.prepare("update cards set state = 'failed', error = ?, updated_at = ? where id = ?").run(error, now(), id)
    },

    setCardRenewed(program: string, cardId: number, semester: number, validUntil: number, tx: Hex) {
      db.prepare('update cards set semester = ?, valid_until = ?, renew_tx = ?, updated_at = ? where program = ? and card_id = ?').run(
        semester,
        validUntil,
        tx,
        now(),
        program,
        cardId,
      )
    },

    setCardRevoked(program: string, cardId: number, reason: string, tx: Hex) {
      db.prepare('update cards set revoked_reason = ?, revoke_tx = ?, updated_at = ? where program = ? and card_id = ?').run(
        reason,
        tx,
        now(),
        program,
        cardId,
      )
    },

    setCardReplaced(program: string, cardId: number, by: number) {
      db.prepare('update cards set replaced_by = ?, updated_at = ? where program = ? and card_id = ?').run(by, now(), program, cardId)
    },

    cardById: (program: string, cardId: number) =>
      db.prepare("select * from cards where program = ? and card_id = ? and state = 'issued'").get(program, cardId) as CardRow | undefined,

    /** Issued cards of a program (optionally one student's), newest first. */
    issuedCards: (program: string, nim?: string) =>
      (nim === undefined
        ? db.prepare("select * from cards where program = ? and state = 'issued' order by card_id desc").all(program)
        : db
            .prepare("select * from cards where program = ? and nim = ? and state = 'issued' order by card_id desc")
            .all(program, nim)) as CardRow[],

    /** The student's newest card that is issued (or still being issued) and neither revoked nor replaced. */
    liveCard: (program: string, nim: string) =>
      db
        .prepare(
          "select * from cards where program = ? and nim = ? and state in ('issuing','issued') and revoked_reason is null and replaced_by is null order by id desc",
        )
        .get(program, nim) as CardRow | undefined,

    close: () => db.close(),
  }
}

export type Store = ReturnType<typeof openStore>

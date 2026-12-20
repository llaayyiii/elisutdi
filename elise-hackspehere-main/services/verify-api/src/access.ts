// "Who checked my credentials": one entry per diploma or KTM an employer checked through this API, so the holder can
// see who looked, when, why, which fields the shared link revealed, what the check found, whether the presenter proved
// they hold it (holder proof), and flag a check they did not expect. An entry never holds the package, a link, a name or
// a NIM: the credential is kept only as credentialRef = HMAC-SHA256(secret, canonical credential id), and `disclosed`
// lists field names, never values.
// The portal asks with the ids of the signed-in student's own credentials; only entries whose ref matches come back.
// Entries older than the retention period are deleted.
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { CardPackage, SharedDiploma } from '@elise/credentials'
import { isRevealed } from '@elise/credentials'

export const CREDENTIAL_KINDS = ['ijazah', 'ktm'] as const
export type CredentialKind = (typeof CREDENTIAL_KINDS)[number]
export type CredentialId = { kind: CredentialKind; id: number }

export const PURPOSE_MAX = 120
export const FLAG_NOTE_MAX = 200
export const FLAG_REASONS = ['not-applied', 'purpose-mismatch', 'other'] as const
export type FlagReason = (typeof FLAG_REASONS)[number]
export const DEFAULT_RETENTION_DAYS = 365
/** credential ids one request may ask about (a student has a diploma or two and a few KTMs) */
export const CREDENTIALS_MAX = 50
export const ACCESS_SECRET_MIN = 32

/** Field names a diploma link always carries, plus `courses` when it opens any course. */
const DIPLOMA_FIELDS = ['name', 'degree', 'institution', 'graduationSemester', 'gpa', 'credits'] as const
/** KTM field → the name an entry keeps (the institution and the card's status are always visible). */
const CARD_FIELD_NAME: Record<string, string> = {
  nama: 'name',
  nim: 'nim',
  email: 'email',
  prodi: 'program',
  fakultas: 'faculty',
  jenjang: 'level',
  angkatan: 'intake',
  foto: 'photo',
}
export const DISCLOSED_NAMES = [
  ...DIPLOMA_FIELDS,
  'courses',
  'studentStatus',
  'nim',
  'email',
  'program',
  'faculty',
  'level',
  'intake',
  'photo',
] as const

/** The names (never the values) of what a shared diploma link reveals. */
export function diplomaDisclosed(pkg: Pick<SharedDiploma, 'disclosures'>): string[] {
  return [...DIPLOMA_FIELDS, ...(pkg.disclosures.length > 0 ? ['courses'] : [])]
}

/** The names (never the values) of what a shared KTM link reveals. */
export function cardDisclosed(pkg: Pick<CardPackage, 'entries'>): string[] {
  const revealed = pkg.entries.filter(isRevealed).map(e => CARD_FIELD_NAME[e.field] ?? e.field)
  return ['institution', 'studentStatus', ...revealed.filter((x, i) => revealed.indexOf(x) === i)]
}

export class InputError extends Error {}

/** Control and formatting characters (incl. bidi overrides) become spaces, runs of space collapse, ends trimmed. */
export const cleanText = (s: string) =>
  s
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The request's `purpose`: absent or blank → null; anything but text, or longer than PURPOSE_MAX → InputError. */
export function cleanPurpose(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') throw new InputError('purpose harus teks')
  const s = cleanText(v)
  if ([...s].length > PURPOSE_MAX) throw new InputError(`purpose paling panjang ${PURPOSE_MAX} karakter`)
  return s || null
}

/** A flag: one of FLAG_REASONS and an optional note of at most FLAG_NOTE_MAX characters. */
export function cleanFlag(reason: unknown, note: unknown): { reason: FlagReason; note: string | null } {
  if (!FLAG_REASONS.includes(reason as FlagReason)) throw new InputError(`reason harus salah satu dari: ${FLAG_REASONS.join(', ')}`)
  if (note !== undefined && note !== null && typeof note !== 'string') throw new InputError('note harus teks')
  const n = typeof note === 'string' ? cleanText(note) : ''
  if ([...n].length > FLAG_NOTE_MAX) throw new InputError(`note paling panjang ${FLAG_NOTE_MAX} karakter`)
  return { reason: reason as FlagReason, note: n || null }
}

/** `[{kind, id}, …]` from a request body: known kinds, positive integer ids, at most CREDENTIALS_MAX, duplicates dropped. */
export function parseCredentials(v: unknown): CredentialId[] {
  if (!Array.isArray(v) || v.length > CREDENTIALS_MAX)
    throw new InputError(`Kirim {"credentials": [{"kind": "ijazah" | "ktm", "id": n}, …]} (paling banyak ${CREDENTIALS_MAX})`)
  const out: CredentialId[] = []
  for (const c of v) {
    const kind = (c as { kind?: unknown })?.kind
    const id = (c as { id?: unknown })?.id
    if (!CREDENTIAL_KINDS.includes(kind as CredentialKind) || !Number.isSafeInteger(id) || (id as number) < 0)
      throw new InputError('Setiap kredensial: {"kind": "ijazah" | "ktm", "id": bilangan bulat ≥ 0}')
    if (!out.some(x => x.kind === kind && x.id === id)) out.push({ kind: kind as CredentialKind, id: id as number })
  }
  return out
}

/**
 * The secret behind credentialRef: ACCESS_LOG_SECRET when set, else one generated once and kept next to the database
 * (owner-only), so refs stay stable across restarts. In memory: a fresh one per instance.
 */
export function accessSecret(dataDir: string, given?: string): string {
  if (given !== undefined) {
    if (given.length < ACCESS_SECRET_MIN) throw new Error(`ACCESS_LOG_SECRET minimal ${ACCESS_SECRET_MIN} karakter`)
    return given
  }
  if (dataDir === ':memory:') return randomBytes(32).toString('base64url')
  const file = join(dataDir, 'access-log.key')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  const secret = randomBytes(32).toString('base64url')
  writeFileSync(file, secret, { mode: 0o600 })
  return secret
}

export type AccessRow = {
  id: number
  ref: string
  kind: CredentialKind
  key_id: string
  org: string
  endpoint: string
  at: string
  valid: number
  outcome: string
  status_code: string
  status_label: string
  status_en: string
  disclosed: string
  purpose: string | null
  flag_reason: FlagReason | null
  flag_note: string | null
  flagged_at: string | null
  holder_confirmed: number | null
}

/** What the holder sees: no key id, no ref. */
export type AccessEntry = {
  id: number
  credential: CredentialId
  at: string
  endpoint: string
  organisation: string
  purpose: string | null
  disclosed: string[]
  result: { valid: boolean; outcome: string; status: { code: string; label: string; en: string } }
  /** the checker asked the presenter to prove they hold it: true = confirmed, false = not confirmed; null = link only */
  holderConfirmed: boolean | null
  flag: { reason: FlagReason; note: string | null; at: string } | null
}

export type KeyFlags = { count: number; latest: { at: string; reason: FlagReason; note: string | null; ref: string } | null }

const DAY_MS = 86_400_000

export function openAccessLog(db: DatabaseSync, opts: { secret: string; scope: Record<CredentialKind, string>; retentionDays?: number }) {
  const retentionDays = opts.retentionDays ?? DEFAULT_RETENTION_DAYS
  if (!(Number.isFinite(retentionDays) && retentionDays > 0)) throw new Error('masa simpan log akses harus > 0 hari')
  db.exec(`
    create table if not exists access(
      id integer primary key autoincrement, ref text not null, kind text not null, key_id text not null, org text not null,
      endpoint text not null, at text not null, valid integer not null, outcome text not null,
      status_code text not null, status_label text not null, status_en text not null, disclosed text not null,
      purpose text, flag_reason text, flag_note text, flagged_at text);
    create index if not exists access_ref on access(ref);
    create index if not exists access_at on access(at);
    create index if not exists access_key on access(key_id);`)
  // added with holder proofs: null = the check used the link only
  const columns = db.prepare('pragma table_info(access)').all() as { name: string }[]
  if (!columns.some(c => c.name === 'holder_confirmed')) db.exec('alter table access add column holder_confirmed integer')

  /** The canonical id: kind, the contract it lives in, and the token or card number. Only its HMAC is stored. */
  const canonical = (c: CredentialId) => `elise:${c.kind}:${opts.scope[c.kind].toLowerCase()}:${c.id}`
  const refOf = (c: CredentialId) => createHmac('sha256', opts.secret).update(canonical(c)).digest('hex')

  const prune = (now = Date.now()) =>
    Number(db.prepare('delete from access where at < ?').run(new Date(now - retentionDays * DAY_MS).toISOString()).changes)

  const view = (r: AccessRow, credential: CredentialId): AccessEntry => ({
    id: r.id,
    credential,
    at: r.at,
    endpoint: r.endpoint,
    organisation: r.org,
    purpose: r.purpose,
    disclosed: JSON.parse(r.disclosed) as string[],
    result: { valid: r.valid === 1, outcome: r.outcome, status: { code: r.status_code, label: r.status_label, en: r.status_en } },
    holderConfirmed: r.holder_confirmed === null || r.holder_confirmed === undefined ? null : r.holder_confirmed === 1,
    flag: r.flag_reason ? { reason: r.flag_reason, note: r.flag_note, at: r.flagged_at as string } : null,
  })

  /** ref → credential for the ids the caller says are theirs */
  const refsOf = (credentials: CredentialId[]) => new Map(credentials.map(c => [refOf(c), c] as const))

  return {
    retentionDays,
    refOf,
    prune,
    record(
      e: {
        credential: CredentialId
        keyId: string
        org: string
        endpoint: string
        purpose: string | null
        disclosed: string[]
        result: { valid: boolean; outcome: string; status: { code: string; label: string; en: string } }
        /** omitted / null: no holder proof was asked for */
        holderConfirmed?: boolean | null
      },
      now = new Date(),
    ) {
      prune(now.getTime())
      db.prepare(
        `insert into access(ref, kind, key_id, org, endpoint, at, valid, outcome, status_code, status_label, status_en, disclosed, purpose,
           holder_confirmed)
         values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        refOf(e.credential),
        e.credential.kind,
        e.keyId,
        e.org,
        e.endpoint,
        now.toISOString(),
        e.result.valid ? 1 : 0,
        e.result.outcome,
        e.result.status.code,
        e.result.status.label,
        e.result.status.en,
        JSON.stringify(e.disclosed),
        e.purpose,
        e.holderConfirmed === undefined || e.holderConfirmed === null ? null : e.holderConfirmed ? 1 : 0,
      )
    },
    /** Entries for these credentials only, newest first. */
    entries(credentials: CredentialId[], limit = 500): AccessEntry[] {
      prune()
      const refs = refsOf(credentials)
      if (refs.size === 0) return []
      const rows = db
        .prepare(`select * from access where ref in (${[...refs.keys()].map(() => '?').join(',')}) order by id desc limit ?`)
        .all(...refs.keys(), limit) as AccessRow[]
      return rows.map(r => view(r, refs.get(r.ref) as CredentialId))
    },
    /** Flags an entry of one of these credentials; null when there is none (or it belongs to another credential). */
    flag(id: number, credentials: CredentialId[], f: { reason: FlagReason; note: string | null }): AccessEntry | 'flagged' | null {
      const row = db.prepare('select * from access where id = ?').get(id) as AccessRow | undefined
      const refs = refsOf(credentials)
      const credential = row ? refs.get(row.ref) : undefined
      if (!row || !credential) return null
      if (row.flag_reason) return 'flagged'
      db.prepare('update access set flag_reason = ?, flag_note = ?, flagged_at = ? where id = ?').run(
        f.reason,
        f.note,
        new Date().toISOString(),
        id,
      )
      return view(db.prepare('select * from access where id = ?').get(id) as AccessRow, credential)
    },
    /** Per key: how many of its checks were flagged, and the latest flag (with a short ref, never the student). */
    flagsByKey(): Map<string, KeyFlags> {
      const out = new Map<string, KeyFlags>()
      const rows = db
        .prepare(
          'select key_id, ref, flag_reason, flag_note, flagged_at from access where flag_reason is not null order by flagged_at desc',
        )
        .all() as Pick<AccessRow, 'key_id' | 'ref' | 'flag_reason' | 'flag_note' | 'flagged_at'>[]
      for (const r of rows) {
        const k = out.get(r.key_id)
        if (k) k.count++
        else
          out.set(r.key_id, {
            count: 1,
            latest: { at: r.flagged_at as string, reason: r.flag_reason as FlagReason, note: r.flag_note, ref: r.ref.slice(0, 12) },
          })
      }
      return out
    },
    /** Checks per key (credentials, not requests). */
    checksByKey(): Map<string, number> {
      const rows = db.prepare('select key_id, count(*) as n from access group by key_id').all() as { key_id: string; n: number }[]
      return new Map(rows.map(r => [r.key_id, Number(r.n)]))
    },
  }
}
export type AccessLog = ReturnType<typeof openAccessLog>

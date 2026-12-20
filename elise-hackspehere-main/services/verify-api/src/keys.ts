// API keys for employers (HR systems, CPNS portals) and the request log. A key is shown once when the superadmin
// issues it; only its SHA-256 is stored. The log keeps who called, when, how many packages, the HTTP status and the
// outcomes (kind:outcome), never a package, a link, a fragment or anything decoded from one.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const KEY_PREFIX = 'elise_vk_'

export type KeyRow = {
  id: string
  label: string
  hash: string
  created_at: string
  created_by: string
  revoked_at: string | null
  revoked_by: string | null
  last_used_at: string | null
  requests: number
  packages: number
  limited: number
}

export type KeyView = {
  id: string
  label: string
  createdAt: string
  createdBy: string
  revokedAt: string | null
  lastUsedAt: string | null
  /** accepted requests, packages verified in them, and requests refused for the rate limit */
  usage: { requests: number; packages: number; limited: number }
}

export type RequestRow = {
  id: number
  key_id: string
  at: string
  endpoint: string
  packages: number
  status: number
  outcomes: string
  ms: number
}

const digest = (key: string) => createHash('sha256').update(key).digest()
export const keyView = (r: KeyRow): KeyView => ({
  id: r.id,
  label: r.label,
  createdAt: r.created_at,
  createdBy: r.created_by,
  revokedAt: r.revoked_at,
  lastUsedAt: r.last_used_at,
  usage: { requests: r.requests, packages: r.packages, limited: r.limited },
})

export function openKeys(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'verify-api.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    pragma journal_mode = wal;
    create table if not exists keys(
      id text primary key, label text not null, hash text not null, created_at text not null, created_by text not null,
      revoked_at text, revoked_by text, last_used_at text,
      requests integer not null default 0, packages integer not null default 0, limited integer not null default 0);
    create table if not exists requests(
      id integer primary key autoincrement, key_id text not null, at text not null, endpoint text not null,
      packages integer not null, status integer not null, outcomes text not null, ms integer not null);`)
  const now = () => new Date().toISOString()
  const get = (id: string) => db.prepare('select * from keys where id = ?').get(id) as KeyRow | undefined

  return {
    path,
    /** the database, shared with the access log */
    db,
    /** A new key: returned once, stored as its SHA-256. */
    issue(label: string, by: string): { row: KeyRow; key: string } {
      const id = randomBytes(5).toString('hex')
      const key = `${KEY_PREFIX}${id}_${randomBytes(24).toString('base64url')}`
      db.prepare('insert into keys(id, label, hash, created_at, created_by) values (?,?,?,?,?)').run(
        id,
        label,
        digest(key).toString('hex'),
        now(),
        by,
      )
      return { row: get(id) as KeyRow, key }
    },
    /** The active key row for a presented key (timing-safe), or null. */
    check(presented: string): KeyRow | null {
      const m = /^elise_vk_([0-9a-f]{10})_[A-Za-z0-9_-]{32}$/.exec(presented)
      if (!m) return null
      const row = get(m[1] as string)
      if (!row || row.revoked_at) return null
      const stored = Buffer.from(row.hash, 'hex')
      const given = digest(presented)
      return stored.length === given.length && timingSafeEqual(stored, given) ? row : null
    },
    revoke(id: string, by: string): KeyRow | null {
      const row = get(id)
      if (!row) return null
      db.prepare('update keys set revoked_at = coalesce(revoked_at, ?), revoked_by = coalesce(revoked_by, ?) where id = ?').run(
        now(),
        by,
        id,
      )
      return get(id) as KeyRow
    },
    list: () => db.prepare('select * from keys order by created_at desc').all() as KeyRow[],
    get,
    /** One API request: usage counters and a log row without any package content. */
    record(r: { keyId: string; endpoint: string; packages: number; status: number; outcomes: string[]; ms: number }) {
      const at = now()
      if (r.status === 429) db.prepare('update keys set limited = limited + 1 where id = ?').run(r.keyId)
      else
        db.prepare('update keys set requests = requests + 1, packages = packages + ?, last_used_at = ? where id = ?').run(
          r.packages,
          at,
          r.keyId,
        )
      db.prepare('insert into requests(key_id, at, endpoint, packages, status, outcomes, ms) values (?,?,?,?,?,?,?)').run(
        r.keyId,
        at,
        r.endpoint,
        r.packages,
        r.status,
        r.outcomes.join(','),
        r.ms,
      )
    },
    requests: (limit = 100, keyId?: string) =>
      (keyId
        ? db.prepare('select * from requests where key_id = ? order by id desc limit ?').all(keyId, limit)
        : db.prepare('select * from requests order by id desc limit ?').all(limit)) as RequestRow[],
    close: () => {
      if (db.isOpen) db.close()
    },
  }
}
export type Keys = ReturnType<typeof openKeys>

/** Sliding one-minute window per key, weighted: a batch of n packages costs n. In memory, per instance. */
export class KeyLimiter {
  private hits = new Map<string, { t: number; n: number }[]>()
  readonly perMinute: number
  constructor(perMinute: number) {
    this.perMinute = perMinute
  }
  /** Seconds to wait (0 = allowed and counted). */
  take(key: string, n: number, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter(h => now - h.t < 60_000)
    const used = recent.reduce((s, h) => s + h.n, 0)
    if (used + n > this.perMinute) {
      this.hits.set(key, recent)
      let free = used + n - this.perMinute
      for (const h of recent) {
        free -= h.n
        if (free <= 0) return Math.max(1, Math.ceil((h.t + 60_000 - now) / 1000))
      }
      return 60
    }
    recent.push({ t: now, n })
    this.hits.set(key, recent)
    return 0
  }
}

// Document-check results, kept with the document's SHA-256 and program. Only the outcome and which fields did not
// match are stored; what the document says (names, NIM, grades) is shown to the uploading admin once and not kept.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { RemediationDraft } from '@elise/ai-guard'
import type { CheckResult } from './documents.ts'
import type { CheckCounts } from './tanya.ts'

export type CheckRow = {
  id: number
  program: string
  sha256: string
  kind: number
  semester: number
  result: CheckResult
  fields: string
  sent: string
  provider: string
  by_hash: string
  created_at: string
  proceeded_at: string | null
}

export const checkView = (r: CheckRow) => ({
  id: r.id,
  sha256: r.sha256,
  kind: r.kind,
  semester: r.semester,
  result: r.result,
  fields: r.fields ? r.fields.split('|') : [],
  provider: r.provider,
  createdAt: r.created_at,
  proceededAt: r.proceeded_at,
})
export type CheckView = ReturnType<typeof checkView>

export function openChecks(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'document-checks.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists checks(
    id integer primary key autoincrement, program text not null, sha256 text not null, kind integer not null, semester integer not null,
    result text not null, fields text not null, sent text not null, provider text not null, by_hash text not null,
    created_at text not null, proceeded_at text)`)
  const byHash = (sub: string) => createHash('sha256').update(`elise-ai-audit:${sub}`).digest('hex').slice(0, 32)
  return {
    add(r: Omit<CheckRow, 'id' | 'created_at' | 'proceeded_at' | 'by_hash'> & { by: string }): CheckRow {
      const res = db
        .prepare(`insert into checks(program, sha256, kind, semester, result, fields, sent, provider, by_hash, created_at)
                  values (?,?,?,?,?,?,?,?,?,?)`)
        .run(r.program, r.sha256, r.kind, r.semester, r.result, r.fields, r.sent, r.provider, byHash(r.by), new Date().toISOString())
      return db.prepare('select * from checks where id = ?').get(Number(res.lastInsertRowid)) as unknown as CheckRow
    },
    get: (id: number) => db.prepare('select * from checks where id = ?').get(id) as unknown as CheckRow | undefined,
    proceed(id: number) {
      db.prepare('update checks set proceeded_at = coalesce(proceeded_at, ?) where id = ?').run(new Date().toISOString(), id)
      return db.prepare('select * from checks where id = ?').get(id) as unknown as CheckRow
    },
    list: (program: string) => db.prepare('select * from checks where program = ? order by id desc').all(program) as unknown as CheckRow[],
    /** Per program: the latest check of each document, counted by outcome. */
    counts(): CheckCounts[] {
      const rows = db
        .prepare('select * from checks where id in (select max(id) from checks group by program, sha256) order by program')
        .all() as unknown as CheckRow[]
      const by = new Map<string, CheckCounts>()
      for (const r of rows) {
        const c = by.get(r.program) ?? { program: r.program, checked: 0, cocok: 0, tidakCocok: 0, tidakTerbaca: 0, proceeded: 0 }
        c.checked++
        if (r.result === 'cocok') c.cocok++
        if (r.result === 'tidak_cocok') c.tidakCocok++
        if (r.result === 'tidak_terbaca') c.tidakTerbaca++
        if (r.proceeded_at && (r.result === 'tidak_cocok' || r.result === 'tidak_terbaca')) c.proceeded++
        by.set(r.program, c)
      }
      return [...by.values()]
    },
    close: () => db.close(),
  }
}
export type Checks = ReturnType<typeof openChecks>

/**
 * Remediation drafts by finding fingerprint (sha256 of the masked finding), so re-opening a finding does not call the
 * model again. Only the draft is kept: no evidence, no user.
 */
export function openRemediationCache(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'remediation-cache.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists drafts(
    fingerprint text primary key, draft text not null, source text not null, provider text not null, model text not null,
    created_at text not null, hits integer not null default 0)`)
  return {
    get(fingerprint: string): RemediationDraft | null {
      const row = db.prepare('select draft from drafts where fingerprint = ?').get(fingerprint) as { draft: string } | undefined
      if (!row) return null
      db.prepare('update drafts set hits = hits + 1 where fingerprint = ?').run(fingerprint)
      return JSON.parse(row.draft) as RemediationDraft
    },
    put(draft: RemediationDraft, provider: string, model: string) {
      db.prepare(
        `insert into drafts(fingerprint, draft, source, provider, model, created_at) values (?,?,?,?,?,?)
         on conflict(fingerprint) do update set draft = excluded.draft, source = excluded.source, provider = excluded.provider,
         model = excluded.model, created_at = excluded.created_at`,
      ).run(draft.fingerprint, JSON.stringify({ ...draft, cached: false }), draft.source, provider, model, new Date().toISOString())
    },
    size: () => (db.prepare('select count(*) as n from drafts').get() as { n: number }).n,
    close: () => db.close(),
  }
}
export type RemediationCache = ReturnType<typeof openRemediationCache>

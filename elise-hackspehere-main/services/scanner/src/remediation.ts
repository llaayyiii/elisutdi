// Remediation per finding: who fixes it, by when, how far along, and what the retests said. Kept by the scanner
// service (SQLite in DATA_DIR), keyed by scan and finding. People move a finding through open → in_progress →
// ready_for_retest; only a retest verdict from the engine can make it verified_fixed or still_vulnerable, so nobody can
// mark a weakness fixed by hand. The deadline comes from the severity, counted from the day the finding was first seen,
// and may be changed by an officer. Every change is in the history with who made it and when.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEADLINE_DAYS, type RemediationDraft, type RemediationLocale, SEVERITIES, type Severity } from '@elise/ai-guard/remediation'
import type { Finding, Retest } from './engine.ts'

export const REMEDIATION_STATUSES = ['open', 'in_progress', 'ready_for_retest', 'verified_fixed', 'still_vulnerable'] as const
export type RemediationStatus = (typeof REMEDIATION_STATUSES)[number]

/** Moves people may make. verified_fixed and still_vulnerable are never a target: only a retest verdict sets them. */
export const TRANSITIONS: Record<RemediationStatus, readonly RemediationStatus[]> = {
  open: ['in_progress'],
  in_progress: ['ready_for_retest', 'open'],
  ready_for_retest: ['in_progress'],
  still_vulnerable: ['in_progress', 'ready_for_retest'],
  verified_fixed: ['in_progress'],
}

export const canMove = (from: RemediationStatus, to: RemediationStatus) => TRANSITIONS[from].includes(to)

/** What a retest verdict does to the status (inconclusive keeps the finding waiting for another retest). */
export const VERDICT_STATUS: Record<'fixed' | 'reproduced' | 'inconclusive', RemediationStatus> = {
  fixed: 'verified_fixed',
  reproduced: 'still_vulnerable',
  inconclusive: 'ready_for_retest',
}

export type HistoryEntry = {
  at: string
  /** the government user's login from the service token, or "engine" for a retest verdict */
  actor: string
  action: 'created' | 'status' | 'owner' | 'deadline' | 'notes' | 'draft' | 'retest_started' | 'retest_verdict'
  from?: string | null
  to?: string | null
  /** e.g. the retest id and verdict, or the draft's language and source */
  note?: string
}

export type RemediationState = {
  scanId: string
  findingId: string
  severity: Severity
  status: RemediationStatus
  owner: string
  /** YYYY-MM-DD (WIB): first seen + DEADLINE_DAYS[severity], unless an officer set it */
  deadline: string
  deadlineSetBy: 'severity' | 'officer'
  /** past the deadline and not verified fixed */
  overdue: boolean
  notes: string
  firstSeen: string
  updatedAt: string
  /** the last retest verdict applied, if any */
  lastRetest: { id: number; verdict: string; at: string; summary: string } | null
  /** which languages already have a cached draft, and the one asked for (null when none yet) */
  draftLocales: RemediationLocale[]
  draft: RemediationDraft | null
  history: HistoryEntry[]
}

export class RemediationError extends Error {
  readonly status: 400 | 404 | 409
  readonly code: string
  constructor(status: 400 | 404 | 409, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const DAY = 86_400_000
const WIB_OFFSET = 7 * 3_600_000
/** The calendar day (WIB) of a moment, as YYYY-MM-DD. */
export const wibDay = (d: Date) => new Date(d.getTime() + WIB_OFFSET).toISOString().slice(0, 10)
/** First seen + the severity's days, as a WIB calendar day. */
export const deadlineFor = (severity: Severity, firstSeen: Date) => wibDay(new Date(firstSeen.getTime() + DEADLINE_DAYS[severity] * DAY))

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const validDate = (s: string) =>
  DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)

/** An engine severity we know, or "low" for anything else (info, empty). */
export const severityOf = (s: unknown): Severity =>
  (SEVERITIES as readonly unknown[]).includes(typeof s === 'string' ? s.toLowerCase() : s)
    ? ((s as string).toLowerCase() as Severity)
    : 'low'

/** The key a finding is known by for retests and remediation: its standalone id when it has one. */
export const findingKey = (f: Pick<Finding, 'id' | 'finding_id'>) => String(f.finding_id ?? f.id)

type Row = {
  scan_id: string
  finding_id: string
  severity: Severity
  status: RemediationStatus
  owner: string
  deadline: string
  deadline_custom: number
  notes: string
  first_seen: string
  updated_at: string
  last_retest_id: number
  last_retest: string | null
}

export type Patch = { status?: unknown; owner?: unknown; deadline?: unknown; notes?: unknown }

export const OWNER_MAX = 120
export const NOTES_MAX = 4000

export function openRemediationStore(dataDir: string, now: () => Date = () => new Date()) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'remediation.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists remediation(
      scan_id text not null, finding_id text not null, severity text not null,
      status text not null default 'open', owner text not null default '',
      deadline text not null, deadline_custom integer not null default 0,
      notes text not null default '', first_seen text not null, updated_at text not null,
      last_retest_id integer not null default 0, last_retest text,
      primary key (scan_id, finding_id));
    create table if not exists remediation_history(
      id integer primary key autoincrement, scan_id text not null, finding_id text not null,
      at text not null, actor text not null, action text not null, from_value text, to_value text, note text);
    create index if not exists remediation_history_finding on remediation_history(scan_id, finding_id, id);
    create table if not exists remediation_drafts(
      scan_id text not null, finding_id text not null, locale text not null,
      fingerprint text not null, source text not null, draft text not null, created_at text not null, created_by text not null,
      primary key (scan_id, finding_id, locale));
  `)

  const getRow = (scanId: string, fid: string) =>
    db.prepare('select * from remediation where scan_id = ? and finding_id = ?').get(scanId, fid) as Row | undefined

  const log = (scanId: string, fid: string, e: Omit<HistoryEntry, 'at'>, at = now().toISOString()) =>
    db
      .prepare(
        'insert into remediation_history(scan_id, finding_id, at, actor, action, from_value, to_value, note) values (?,?,?,?,?,?,?,?)',
      )
      .run(scanId, fid, at, e.actor, e.action, e.from ?? null, e.to ?? null, e.note ?? null)

  const history = (scanId: string, fid: string): HistoryEntry[] =>
    (
      db
        .prepare(
          'select at, actor, action, from_value, to_value, note from remediation_history where scan_id = ? and finding_id = ? order by id',
        )
        .all(scanId, fid) as {
        at: string
        actor: string
        action: HistoryEntry['action']
        from_value: string | null
        to_value: string | null
        note: string | null
      }[]
    ).map(h => ({
      at: h.at,
      actor: h.actor,
      action: h.action,
      ...(h.from_value !== null ? { from: h.from_value } : {}),
      ...(h.to_value !== null ? { to: h.to_value } : {}),
      ...(h.note !== null ? { note: h.note } : {}),
    }))

  /** Makes sure the finding has a row; keeps a computed deadline in step with the engine's severity. */
  function ensure(scanId: string, f: Pick<Finding, 'id' | 'finding_id' | 'severity' | 'ts'>): Row {
    const fid = findingKey(f)
    const severity = severityOf(f.severity)
    const row = getRow(scanId, fid)
    if (!row) {
      const seen = f.ts && !Number.isNaN(Date.parse(f.ts)) ? new Date(f.ts) : now()
      const at = now().toISOString()
      db.prepare('insert into remediation(scan_id, finding_id, severity, deadline, first_seen, updated_at) values (?,?,?,?,?,?)').run(
        scanId,
        fid,
        severity,
        deadlineFor(severity, seen),
        seen.toISOString(),
        at,
      )
      log(scanId, fid, { actor: 'engine', action: 'created', to: 'open', note: severity }, at)
      return getRow(scanId, fid) as Row
    }
    if (row.severity !== severity) {
      const deadline = row.deadline_custom ? row.deadline : deadlineFor(severity, new Date(row.first_seen))
      db.prepare('update remediation set severity = ?, deadline = ? where scan_id = ? and finding_id = ?').run(
        severity,
        deadline,
        scanId,
        fid,
      )
      return getRow(scanId, fid) as Row
    }
    return row
  }

  const draftOf = (scanId: string, fid: string, locale: RemediationLocale): RemediationDraft | null => {
    const r = db
      .prepare('select draft from remediation_drafts where scan_id = ? and finding_id = ? and locale = ?')
      .get(scanId, fid, locale) as { draft: string } | undefined
    return r ? (JSON.parse(r.draft) as RemediationDraft) : null
  }

  function view(row: Row, locale: RemediationLocale): RemediationState {
    const locales = (
      db
        .prepare('select locale from remediation_drafts where scan_id = ? and finding_id = ? order by locale')
        .all(row.scan_id, row.finding_id) as {
        locale: RemediationLocale
      }[]
    ).map(r => r.locale)
    return {
      scanId: row.scan_id,
      findingId: row.finding_id,
      severity: row.severity,
      status: row.status,
      owner: row.owner,
      deadline: row.deadline,
      deadlineSetBy: row.deadline_custom ? 'officer' : 'severity',
      overdue: row.status !== 'verified_fixed' && wibDay(now()) > row.deadline,
      notes: row.notes,
      firstSeen: row.first_seen,
      updatedAt: row.updated_at,
      lastRetest: row.last_retest ? (JSON.parse(row.last_retest) as RemediationState['lastRetest']) : null,
      draftLocales: locales,
      draft: draftOf(row.scan_id, row.finding_id, locale),
      history: history(row.scan_id, row.finding_id),
    }
  }

  const setStatus = (row: Row, to: RemediationStatus, actor: string, action: HistoryEntry['action'] = 'status', note?: string) => {
    const at = now().toISOString()
    db.prepare('update remediation set status = ?, updated_at = ? where scan_id = ? and finding_id = ?').run(
      to,
      at,
      row.scan_id,
      row.finding_id,
    )
    log(row.scan_id, row.finding_id, { actor, action, from: row.status, to, ...(note ? { note } : {}) }, at)
  }

  return {
    ensure,

    /** The finding's state in `locale` (its cached draft in that language, if any); null when never seen. */
    get(scanId: string, fid: string, locale: RemediationLocale = 'en'): RemediationState | null {
      const row = getRow(scanId, fid)
      return row ? view(row, locale) : null
    },

    /** Every finding of the scan, in the engine's order, rows created on first sight. */
    list(scanId: string, findings: Finding[], locale: RemediationLocale = 'en'): RemediationState[] {
      return findings.map(f => view(ensure(scanId, f), locale))
    },

    /** An officer's change: status (only allowed moves), owner, deadline (YYYY-MM-DD, or null for the computed one), notes. */
    patch(scanId: string, fid: string, p: Patch, actor: string, locale: RemediationLocale = 'en'): RemediationState {
      const row = getRow(scanId, fid)
      if (!row) throw new RemediationError(404, 'not_found', 'temuan belum dikenal; buka daftar remediasi pemindaian ini dulu')
      const keys = Object.keys(p).filter(k => (p as Record<string, unknown>)[k] !== undefined)
      if (!keys.length) throw new RemediationError(400, 'empty', 'kirim status, owner, deadline, atau notes')
      for (const k of keys)
        if (!['status', 'owner', 'deadline', 'notes'].includes(k))
          throw new RemediationError(400, 'unknown_field', `field tidak dikenal: ${k.slice(0, 30)}`)

      let status: RemediationStatus | undefined
      if (p.status !== undefined) {
        if (!(REMEDIATION_STATUSES as readonly unknown[]).includes(p.status))
          throw new RemediationError(400, 'bad_status', 'status tidak dikenal')
        status = p.status as RemediationStatus
        if (status !== row.status && !canMove(row.status, status))
          throw new RemediationError(
            409,
            'invalid_transition',
            status === 'verified_fixed' || status === 'still_vulnerable'
              ? 'status ini hanya bisa diberikan oleh hasil uji ulang'
              : `tidak bisa pindah dari ${row.status} ke ${status}`,
          )
      }
      let owner: string | undefined
      if (p.owner !== undefined) {
        if (typeof p.owner !== 'string' || p.owner.trim().length > OWNER_MAX)
          throw new RemediationError(400, 'bad_owner', `owner paling panjang ${OWNER_MAX} karakter`)
        owner = p.owner.replace(/\s+/g, ' ').trim()
      }
      let deadline: string | null | undefined
      if (p.deadline !== undefined) {
        if (p.deadline !== null && (typeof p.deadline !== 'string' || !validDate(p.deadline)))
          throw new RemediationError(400, 'bad_deadline', 'deadline harus tanggal YYYY-MM-DD atau null')
        deadline = p.deadline as string | null
      }
      let notes: string | undefined
      if (p.notes !== undefined) {
        if (typeof p.notes !== 'string' || p.notes.length > NOTES_MAX)
          throw new RemediationError(400, 'bad_notes', `notes paling panjang ${NOTES_MAX} karakter`)
        notes = p.notes.trim()
      }

      const at = now().toISOString()
      db.exec('begin')
      try {
        if (status !== undefined && status !== row.status) setStatus(row, status, actor)
        if (owner !== undefined && owner !== row.owner) {
          db.prepare('update remediation set owner = ?, updated_at = ? where scan_id = ? and finding_id = ?').run(owner, at, scanId, fid)
          log(scanId, fid, { actor, action: 'owner', from: row.owner || null, to: owner || null }, at)
        }
        if (deadline !== undefined) {
          const next = deadline ?? deadlineFor(row.severity, new Date(row.first_seen))
          const custom = deadline === null ? 0 : 1
          if (next !== row.deadline || custom !== row.deadline_custom) {
            db.prepare('update remediation set deadline = ?, deadline_custom = ?, updated_at = ? where scan_id = ? and finding_id = ?').run(
              next,
              custom,
              at,
              scanId,
              fid,
            )
            log(scanId, fid, { actor, action: 'deadline', from: row.deadline, to: next, ...(custom ? {} : { note: 'severity' }) }, at)
          }
        }
        if (notes !== undefined && notes !== row.notes) {
          db.prepare('update remediation set notes = ?, updated_at = ? where scan_id = ? and finding_id = ?').run(notes, at, scanId, fid)
          log(scanId, fid, { actor, action: 'notes' }, at)
        }
        db.exec('commit')
      } catch (e) {
        db.exec('rollback')
        throw e
      }
      return view(getRow(scanId, fid) as Row, locale)
    },

    /** A retest was started: a finding being worked on (or found still vulnerable) now waits for the verdict. */
    retestStarted(scanId: string, fid: string, actor: string, retestId?: number) {
      const row = getRow(scanId, fid)
      if (!row) return
      const note = retestId ? `retest #${retestId}` : undefined
      if (row.status === 'open' || row.status === 'in_progress' || row.status === 'still_vulnerable')
        setStatus(row, 'ready_for_retest', actor, 'retest_started', note)
      else log(scanId, fid, { actor, action: 'retest_started', ...(note ? { note } : {}) })
    },

    /**
     * Applies finished retest verdicts not applied yet, oldest first: fixed → verified_fixed, reproduced →
     * still_vulnerable, inconclusive → ready_for_retest with a note. Returns how many were applied.
     */
    applyRetests(scanId: string, fid: string, retests: readonly Retest[]): number {
      const row = getRow(scanId, fid)
      if (!row) return 0
      const done = retests
        .filter(r => r.status === 'completed' && (r.verdict === 'fixed' || r.verdict === 'reproduced' || r.verdict === 'inconclusive'))
        .filter(r => r.id > row.last_retest_id)
        .sort((a, b) => a.id - b.id)
      let current = row
      for (const r of done) {
        const verdict = r.verdict as keyof typeof VERDICT_STATUS
        const to = VERDICT_STATUS[verdict]
        const at = r.finished_at && !Number.isNaN(Date.parse(r.finished_at)) ? new Date(r.finished_at).toISOString() : now().toISOString()
        const last = { id: r.id, verdict, at, summary: (r.summary ?? '').slice(0, 1000) }
        db.prepare(
          'update remediation set status = ?, last_retest_id = ?, last_retest = ?, updated_at = ? where scan_id = ? and finding_id = ?',
        ).run(to, r.id, JSON.stringify(last), now().toISOString(), scanId, fid)
        log(
          scanId,
          fid,
          {
            actor: 'engine',
            action: 'retest_verdict',
            from: current.status,
            to,
            note: `retest #${r.id}: ${verdict}${verdict === 'inconclusive' ? ' — uji ulang lagi' : ''}`,
          },
          at,
        )
        current = getRow(scanId, fid) as Row
      }
      return done.length
    },

    draft: draftOf,

    /** Keeps the draft for the finding and language (replacing an older one), with who asked for it. */
    putDraft(scanId: string, fid: string, draft: RemediationDraft, actor: string, regenerated: boolean) {
      const at = now().toISOString()
      db.prepare(
        `insert into remediation_drafts(scan_id, finding_id, locale, fingerprint, source, draft, created_at, created_by) values (?,?,?,?,?,?,?,?)
         on conflict(scan_id, finding_id, locale) do update set fingerprint = excluded.fingerprint, source = excluded.source,
         draft = excluded.draft, created_at = excluded.created_at, created_by = excluded.created_by`,
      ).run(scanId, fid, draft.locale, draft.fingerprint, draft.source, JSON.stringify({ ...draft, cached: false }), at, actor)
      log(scanId, fid, { actor, action: 'draft', to: draft.source, note: `${draft.locale}${regenerated ? ' (regenerate)' : ''}` }, at)
    },

    close: () => db.close(),
  }
}

export type RemediationStore = ReturnType<typeof openRemediationStore>

// Scholarship applications. A funder opens an application window for one of its funds and a semester, with plain
// criteria text. A student applies with a short statement and, optionally, a supporting document (kept here,
// encrypted, never on a chain). The student's campus verifies enrolment: SIAKAD says "aktif" and the student is in the
// program's newest Terverifikasi report, proven by their own record and its Merkle proof, which this service checks on
// AcademicAnchor. The funder then approves: the student goes through the same eligibility check as a batch row, joins
// the window's batch, and is authorized on EducationFund at once; paying and the student's confirmation follow the
// existing batch flow. Nothing personal goes on-chain beyond what that flow already records.
//
// DIAJUKAN → DIVERIFIKASI_KAMPUS → DISETUJUI, or DITOLAK (by the campus or the funder, always with a reason).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { GradeRecord } from '@elise/hashing'
import { forbidden, type ServiceClaims } from '@elise/service-auth'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { getAddress, type Hex, isAddress, zeroAddress } from 'viem'
import { filesKeyFrom, MAX_DOCUMENT_BYTES, openDocument, sealDocument, sha256Hex, sniffType } from './files.ts'

export const APPLICATION_STATUSES = ['DIAJUKAN', 'DIVERIFIKASI_KAMPUS', 'DISETUJUI', 'DITOLAK'] as const
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]

export class ApplicationError extends Error {
  readonly status: ContentfulStatusCode
  constructor(status: ContentfulStatusCode, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: ContentfulStatusCode, message: string) => new ApplicationError(status, message)

/** What the applications need from the rest of the service (the chain and the batch store); stubbed in tests. */
export type ApplicationOps = {
  fund(fundId: string): { code: string; name: string; state: string } | undefined
  /** On-chain check of the campus's proof: the program is Terverifikasi for `semester` and the record is in it. */
  verifyEnrolment(program: string, semester: number, record: GradeRecord, proof: Hex[]): Promise<void>
  /** The batch eligibility check now, then add to `batchId` (or a new batch) and authorize. */
  admit(input: {
    batchId: number | null
    fundId: Hex
    semester: number
    nim: string
    wallet: Hex
    golongan: number
    allowance: number
  }): Promise<{ batchId: number; item: { id: number; state: string; error: string | null } }>
  /** EducationFund state of an admitted applicant's row, or null. */
  itemState(itemId: number): Promise<{ local: string; onChain: string | null } | null>
}

type WindowRow = {
  id: number
  fund_id: Hex
  semester: number
  title: string
  criteria: string
  allowance: number
  golongan: number
  closes_at: number | null
  state: 'open' | 'closed'
  batch_id: number | null
  opened_by: string
  created_at: string
}
type ApplicationRow = {
  id: number
  window_id: number
  nim: string
  program: string
  statement: string
  doc_sha: string | null
  doc_name: string | null
  doc_type: string | null
  doc_size: number | null
  status: ApplicationStatus
  campus_semester: number | null
  campus_by: string | null
  campus_at: string | null
  decided_by: string | null
  decided_at: string | null
  rejected_by: 'kampus' | 'pemberi' | null
  reject_reason: string | null
  item_id: number | null
  batch_id: number | null
  error: string | null
  created_at: string
  updated_at: string
}

export type WindowView = {
  id: number
  fundId: Hex
  fundCode: string | null
  fundName: string | null
  semester: number
  title: string
  criteria: string
  allowance: number
  golongan: number
  closesAt: number | null
  open: boolean
  state: 'open' | 'closed'
  batchId: number | null
  createdAt: string
  counts?: Record<ApplicationStatus, number>
}

export type ApplicationView = {
  id: number
  windowId: number
  fundId: Hex
  fundCode: string | null
  fundName: string | null
  semester: number
  windowTitle: string
  nim: string
  program: string
  /** the student's statement: for the student and the funder, not for the campus */
  statement: string | null
  document: { name: string; type: string; size: number; sha256: string } | null
  status: ApplicationStatus
  campus: { semester: number; by: string; at: string } | null
  decision: { by: string; at: string } | null
  rejection: { by: 'kampus' | 'pemberi'; reason: string } | null
  batchId: number | null
  itemId: number | null
  /** EducationFund state once approved (AUTHORIZED, SETTLED, …) */
  onChain: string | null
  error: string | null
  createdAt: string
  updatedAt: string
}

const text = (v: unknown, field: string, min: number, max: number) => {
  if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) throw fail(400, `${field} wajib, ${min}–${max} karakter`)
  return v.trim()
}
const HEX32 = /^0x[0-9a-fA-F]{64}$/
const STAFF = new Set(['admin', 'dosen'])

export function createApplications(opts: { dataDir: string; filesKey?: string; ops: ApplicationOps; now?: () => number }) {
  let path = ':memory:'
  if (opts.dataDir !== ':memory:') {
    mkdirSync(opts.dataDir, { recursive: true })
    path = join(opts.dataDir, 'applications.db')
  }
  const key = opts.filesKey ? filesKeyFrom(opts.filesKey) : null
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000))
  const iso = () => new Date(now() * 1000).toISOString()
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists windows(id integer primary key autoincrement, fund_id text not null, semester integer not null,
      title text not null, criteria text not null, allowance integer not null, golongan integer not null, closes_at integer,
      state text not null, batch_id integer, opened_by text not null, created_at text not null);
    create table if not exists applications(id integer primary key autoincrement, window_id integer not null, nim text not null,
      program text not null, statement text not null, doc_sha text, doc_name text, doc_type text, doc_size integer,
      status text not null, campus_semester integer, campus_by text, campus_at text, decided_by text, decided_at text,
      rejected_by text, reject_reason text, item_id integer, batch_id integer, error text, created_at text not null,
      updated_at text not null, unique(window_id, nim));
    create table if not exists documents(application_id integer primary key, blob blob not null);`)

  const windowRow = (id: number) => db.prepare('select * from windows where id = ?').get(id) as WindowRow | undefined
  const appRow = (id: number) => db.prepare('select * from applications where id = ?').get(id) as ApplicationRow | undefined
  const isOpen = (w: WindowRow) => w.state === 'open' && (w.closes_at === null || now() < w.closes_at)
  const update = (id: number, fields: Partial<ApplicationRow>) => {
    const keys = Object.keys(fields) as (keyof ApplicationRow)[]
    db.prepare(`update applications set ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? where id = ?`).run(
      ...keys.map(k => (fields[k] ?? null) as string | number | null),
      iso(),
      id,
    )
  }

  const windowView = (w: WindowRow, withCounts = false): WindowView => {
    const f = opts.ops.fund(w.fund_id)
    const v: WindowView = {
      id: w.id,
      fundId: w.fund_id,
      fundCode: f?.code ?? null,
      fundName: f?.name ?? null,
      semester: w.semester,
      title: w.title,
      criteria: w.criteria,
      allowance: w.allowance,
      golongan: w.golongan,
      closesAt: w.closes_at,
      open: isOpen(w),
      state: w.state,
      batchId: w.batch_id,
      createdAt: w.created_at,
    }
    if (withCounts) {
      const rows = db.prepare('select status, count(*) as n from applications where window_id = ? group by status').all(w.id) as {
        status: ApplicationStatus
        n: number
      }[]
      v.counts = Object.fromEntries(APPLICATION_STATUSES.map(s => [s, rows.find(r => r.status === s)?.n ?? 0])) as Record<
        ApplicationStatus,
        number
      >
    }
    return v
  }

  async function appView(a: ApplicationRow, k: ServiceClaims): Promise<ApplicationView> {
    const w = windowRow(a.window_id) as WindowRow
    const f = opts.ops.fund(w.fund_id)
    const campusOnly = STAFF.has(k.role)
    const state = a.item_id ? await opts.ops.itemState(a.item_id).catch(() => null) : null
    return {
      id: a.id,
      windowId: a.window_id,
      fundId: w.fund_id,
      fundCode: f?.code ?? null,
      fundName: f?.name ?? null,
      semester: w.semester,
      windowTitle: w.title,
      nim: a.nim,
      program: a.program,
      statement: campusOnly ? null : a.statement,
      document:
        campusOnly || !a.doc_sha
          ? null
          : { name: a.doc_name ?? 'berkas', type: a.doc_type ?? 'application/octet-stream', size: a.doc_size ?? 0, sha256: a.doc_sha },
      status: a.status,
      campus: a.campus_semester && a.campus_by && a.campus_at ? { semester: a.campus_semester, by: a.campus_by, at: a.campus_at } : null,
      decision: a.decided_by && a.decided_at ? { by: a.decided_by, at: a.decided_at } : null,
      rejection: a.rejected_by && a.reject_reason ? { by: a.rejected_by, reason: a.reject_reason } : null,
      batchId: a.batch_id,
      itemId: a.item_id,
      onChain: state?.onChain ?? null,
      error: a.error,
      createdAt: a.created_at,
      updatedAt: a.updated_at,
    }
  }

  const requireGov = (k: ServiceClaims) => {
    if (k.role !== 'pemerintah') throw forbidden('Hanya petugas pemberi dana')
  }

  /** A row the caller may see: the applicant, staff of the applicant's program, or government. */
  function visible(k: ServiceClaims, id: number) {
    const a = appRow(id)
    const ok =
      !!a &&
      (k.role === 'pemerintah' ||
        (k.role === 'mahasiswa' && k.nim === a.nim && k.program === a.program) ||
        (STAFF.has(k.role) && k.program === a.program))
    if (!ok) throw fail(404, 'Pengajuan tidak ditemukan')
    return a as ApplicationRow
  }

  return {
    openWindow(k: ServiceClaims, b: Record<string, unknown>) {
      requireGov(k)
      if (typeof b.fundId !== 'string' || !HEX32.test(b.fundId)) throw fail(400, 'fundId tidak valid')
      const f = opts.ops.fund(b.fundId)
      if (f?.state !== 'created') throw fail(404, 'Dana tidak ditemukan')
      if (!Number.isInteger(b.semester) || (b.semester as number) <= 0) throw fail(400, 'semester tidak valid')
      const title = text(b.title, 'Judul', 3, 120)
      const criteria = text(b.criteria, 'Kriteria', 10, 2000)
      if (!Number.isInteger(b.allowance) || (b.allowance as number) < 0) throw fail(400, 'Biaya hidup harus rupiah tanpa desimal')
      const golongan = b.golongan ?? 1
      if (!Number.isInteger(golongan) || (golongan as number) < 0 || (golongan as number) > 255) throw fail(400, 'golongan tidak valid')
      const closesAt = b.closesAt === undefined || b.closesAt === null ? null : Number(b.closesAt)
      if (closesAt !== null && (!Number.isInteger(closesAt) || closesAt <= now())) throw fail(400, 'Tanggal tutup harus di masa depan')
      const id = Number(
        db
          .prepare(
            "insert into windows(fund_id, semester, title, criteria, allowance, golongan, closes_at, state, opened_by, created_at) values (?,?,?,?,?,?,?,'open',?,?)",
          )
          .run(
            b.fundId.toLowerCase(),
            b.semester as number,
            title,
            criteria,
            b.allowance as number,
            golongan as number,
            closesAt,
            k.sub,
            iso(),
          ).lastInsertRowid,
      )
      return windowView(windowRow(id) as WindowRow, true)
    },

    closeWindow(k: ServiceClaims, id: number) {
      requireGov(k)
      if (!windowRow(id)) throw fail(404, 'Jendela pengajuan tidak ditemukan')
      db.prepare("update windows set state = 'closed' where id = ?").run(id)
      return windowView(windowRow(id) as WindowRow, true)
    },

    /** Government sees every window with counts; everyone else the open ones. */
    windows(k: ServiceClaims) {
      const rows = db.prepare('select * from windows order by id desc').all() as WindowRow[]
      return k.role === 'pemerintah' ? rows.map(w => windowView(w, true)) : rows.filter(isOpen).map(w => windowView(w))
    },

    async apply(k: ServiceClaims, windowId: number, b: Record<string, unknown>) {
      if (k.role !== 'mahasiswa' || !k.nim || !k.program) throw forbidden('Hanya mahasiswa yang dapat mengajukan')
      const w = windowRow(windowId)
      if (!w || !isOpen(w)) throw fail(404, 'Jendela pengajuan tidak ditemukan atau sudah ditutup')
      const statement = text(b.statement, 'Pernyataan', 20, 2000)
      let doc: { bytes: Uint8Array; name: string; type: string; sha: string } | null = null
      const d = b.document as { name?: unknown; base64?: unknown } | null | undefined
      if (d && typeof d === 'object') {
        if (!key) throw fail(503, 'Penyimpanan berkas pendukung belum dikonfigurasi (FILES_KEY)')
        if (typeof d.base64 !== 'string' || !d.base64) throw fail(400, 'Berkas pendukung kosong')
        const bytes = new Uint8Array(Buffer.from(d.base64, 'base64'))
        if (bytes.length === 0) throw fail(400, 'Berkas pendukung kosong')
        if (bytes.length > MAX_DOCUMENT_BYTES) throw fail(413, 'Berkas pendukung lebih dari 2 MB')
        const type = sniffType(bytes)
        if (!type) throw fail(415, 'Berkas pendukung harus PDF, PNG, atau JPEG')
        const name = (typeof d.name === 'string' && d.name.trim() ? d.name.trim() : 'berkas')
          .replace(/[^\p{L}\p{N}._ -]/gu, '_')
          .slice(0, 120)
        doc = { bytes, name, type, sha: sha256Hex(bytes) }
      }
      const nim = k.nim.toUpperCase()
      if (db.prepare('select 1 from applications where window_id = ? and nim = ?').get(windowId, nim))
        throw fail(409, 'Anda sudah mengajukan di jendela ini')
      const t = iso()
      const id = Number(
        db
          .prepare(
            `insert into applications(window_id, nim, program, statement, doc_sha, doc_name, doc_type, doc_size, status, created_at, updated_at)
             values (?,?,?,?,?,?,?,?,'DIAJUKAN',?,?)`,
          )
          .run(windowId, nim, k.program, statement, doc?.sha ?? null, doc?.name ?? null, doc?.type ?? null, doc?.bytes.length ?? null, t, t)
          .lastInsertRowid,
      )
      if (doc && key)
        db.prepare('insert into documents(application_id, blob) values (?,?)').run(id, sealDocument(key, id, doc.sha, doc.bytes))
      return appView(appRow(id) as ApplicationRow, k)
    },

    /** The student's own, the campus's program, or (government) all; `windowId` narrows it. */
    async list(k: ServiceClaims, windowId?: number) {
      const where: string[] = []
      const args: (string | number)[] = []
      if (k.role === 'mahasiswa') {
        if (!k.nim || !k.program) throw forbidden()
        where.push('nim = ?', 'program = ?')
        args.push(k.nim.toUpperCase(), k.program)
      } else if (STAFF.has(k.role)) {
        if (!k.program) throw forbidden()
        where.push('program = ?')
        args.push(k.program)
      } else if (k.role !== 'pemerintah') throw forbidden()
      if (windowId) {
        where.push('window_id = ?')
        args.push(windowId)
      }
      const rows = db
        .prepare(`select * from applications ${where.length ? `where ${where.join(' and ')}` : ''} order by id desc`)
        .all(...args) as ApplicationRow[]
      return Promise.all(rows.map(a => appView(a, k)))
    },

    /** The decrypted supporting document: for the applicant and government only. */
    document(k: ServiceClaims, id: number) {
      const a = visible(k, id)
      if (STAFF.has(k.role) || !a.doc_sha) throw fail(404, 'Berkas tidak ditemukan')
      if (!key) throw fail(503, 'Penyimpanan berkas pendukung belum dikonfigurasi (FILES_KEY)')
      const row = db.prepare('select blob from documents where application_id = ?').get(id) as { blob: Uint8Array } | undefined
      if (!row) throw fail(404, 'Berkas tidak ditemukan')
      return {
        bytes: openDocument(key, id, a.doc_sha, row.blob),
        type: a.doc_type ?? 'application/octet-stream',
        name: a.doc_name ?? 'berkas',
      }
    },

    /** The campus admin of the applicant's program: verified with an enrolment proof, or rejected with a reason. */
    async campus(k: ServiceClaims, id: number, b: Record<string, unknown>) {
      const a = visible(k, id)
      if (k.role !== 'admin' || k.program !== a.program) throw forbidden('Hanya admin prodi mahasiswa ini')
      if (a.status !== 'DIAJUKAN') throw fail(409, 'Pengajuan ini sudah diproses')
      if (b.decision === 'reject') {
        update(id, {
          status: 'DITOLAK',
          rejected_by: 'kampus',
          reject_reason: text(b.reason, 'Alasan', 5, 500),
          decided_by: k.sub,
          decided_at: iso(),
        })
        return appView(appRow(id) as ApplicationRow, k)
      }
      if (b.decision !== 'verify') throw fail(400, 'decision harus verify atau reject')
      const record = b.record as GradeRecord | undefined
      const proof = b.proof as Hex[] | undefined
      if (
        !Number.isInteger(b.semester) ||
        !record ||
        typeof record !== 'object' ||
        !Array.isArray(proof) ||
        !proof.every(p => HEX32.test(p))
      )
        throw fail(400, 'semester, record, dan proof wajib')
      if (String(record.nim).toUpperCase() !== a.nim) throw fail(400, 'Record bukan milik mahasiswa ini')
      await opts.ops.verifyEnrolment(a.program, b.semester as number, record, proof)
      update(id, { status: 'DIVERIFIKASI_KAMPUS', campus_semester: b.semester as number, campus_by: k.sub, campus_at: iso(), error: null })
      return appView(appRow(id) as ApplicationRow, k)
    },

    /** The funder approves a campus-verified application: eligibility check now, into the window's batch, authorized. */
    async approve(k: ServiceClaims, id: number, b: Record<string, unknown>) {
      requireGov(k)
      const a = visible(k, id)
      if (a.status !== 'DIVERIFIKASI_KAMPUS') throw fail(409, 'Hanya pengajuan yang sudah diverifikasi kampus yang bisa disetujui')
      const w = windowRow(a.window_id) as WindowRow
      const wallet = typeof b.wallet === 'string' && isAddress(b.wallet, { strict: false }) ? getAddress(b.wallet) : zeroAddress
      try {
        const r = await opts.ops.admit({
          batchId: w.batch_id,
          fundId: w.fund_id,
          semester: w.semester,
          nim: a.nim,
          wallet,
          golongan: w.golongan,
          allowance: w.allowance,
        })
        if (w.batch_id === null) db.prepare('update windows set batch_id = ? where id = ?').run(r.batchId, w.id)
        if (r.item.state !== 'authorized') {
          update(id, { batch_id: r.batchId, error: r.item.error ?? `otorisasi ${r.item.state}` })
          throw fail(502, `Otorisasi gagal: ${r.item.error ?? r.item.state}`)
        }
        update(id, { status: 'DISETUJUI', item_id: r.item.id, batch_id: r.batchId, decided_by: k.sub, decided_at: iso(), error: null })
      } catch (e) {
        if (!(e instanceof ApplicationError)) update(id, { error: (e as Error).message })
        throw e
      }
      return appView(appRow(id) as ApplicationRow, k)
    },

    reject(k: ServiceClaims, id: number, b: Record<string, unknown>) {
      requireGov(k)
      const a = visible(k, id)
      if (a.status !== 'DIAJUKAN' && a.status !== 'DIVERIFIKASI_KAMPUS') throw fail(409, 'Pengajuan ini sudah diputuskan')
      update(id, {
        status: 'DITOLAK',
        rejected_by: 'pemberi',
        reject_reason: text(b.reason, 'Alasan', 5, 500),
        decided_by: k.sub,
        decided_at: iso(),
      })
      return appView(appRow(id) as ApplicationRow, k)
    },

    close: () => db.close(),
  }
}

export type Applications = ReturnType<typeof createApplications>

/** Routes under /windows and /applications; each route checks the caller's role itself. */
export function mountApplications(app: Hono<{ Variables: { claims: ServiceClaims } }>, apps: Applications) {
  const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const id = (c: Context, name = 'id') => {
    const n = Number(c.req.param(name))
    if (!Number.isInteger(n) || n <= 0) throw fail(404, 'Tidak ditemukan')
    return n
  }
  app.get('/windows', c => c.json(apps.windows(c.get('claims'))))
  app.post('/windows', async c => c.json(apps.openWindow(c.get('claims'), await body(c)), 201))
  app.post('/windows/:id/close', c => c.json(apps.closeWindow(c.get('claims'), id(c))))
  // base64 grows a 2 MB file to about 2.7 MB
  app.post(
    '/windows/:id/applications',
    bodyLimit({
      maxSize: 3 * 1024 * 1024,
      onError: () => {
        throw fail(413, 'Berkas pendukung lebih dari 2 MB')
      },
    }),
    async c => c.json(await apps.apply(c.get('claims'), id(c), await body(c)), 201),
  )
  app.get('/applications', async c => {
    const w = Number(c.req.query('window') ?? 0)
    return c.json(await apps.list(c.get('claims'), Number.isInteger(w) && w > 0 ? w : undefined))
  })
  app.get('/applications/:id/document', c => {
    const d = apps.document(c.get('claims'), id(c))
    return new Response(new Uint8Array(d.bytes), {
      headers: {
        'content-type': d.type,
        'content-disposition': `attachment; filename="${d.name.replace(/"/g, '')}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  })
  app.post('/applications/:id/campus', async c => c.json(await apps.campus(c.get('claims'), id(c), await body(c))))
  app.post('/applications/:id/approve', async c => c.json(await apps.approve(c.get('claims'), id(c), await body(c))))
  app.post('/applications/:id/reject', async c => c.json(apps.reject(c.get('claims'), id(c), await body(c))))
}

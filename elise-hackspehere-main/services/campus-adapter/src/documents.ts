// Campus documents: evidence for a grade revision, an SK yudisium, a scan of a pre-digital diploma, a KHS/transcript.
// The file never leaves the campus: it is checked by its magic bytes (PDF, PNG, JPEG only, at most 5 MB), encrypted
// at rest with AES-256-GCM (key from FILES_KEY, a fresh IV per file, the program and hash as associated data) and
// served back only to this program's staff. On-chain, DocumentRegistry gets only its SHA-256, its kind and a `ref`
// that binds it to the record it supports, written with this program's campus key. The ref is salted with 32 random
// bytes kept in the document row (`refOf`): an SK yudisium's context names a NIM, and NIMs are few enough to try them
// all against an unsalted hash. Uploading the same file again returns the same document instead of a second record.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Connection, documentRegistryAbi, revertName, send } from '@elise/chain'
import { isCourseRecord } from '@elise/hashing'
import { isStaffOf, type ServiceClaims } from '@elise/service-auth'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { concat, type Hex, keccak256, toHex, zeroHash } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import type { guards } from './auth.ts'
import { fail } from './errors.ts'

export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const MIN_FILES_KEY_BYTES = 32

/** DocumentRegistry kinds. 1 and 2 are attached to a revision or a yudisium; 3–5 are archive documents. */
export const DOCUMENT_KIND = { BUKTI_REVISI: 1, SK_YUDISIUM: 2, IJAZAH_LAMA: 3, DOKUMEN_NILAI: 4, LAINNYA: 5 } as const
export type DocumentKind = 1 | 2 | 3 | 4 | 5

export type FileType = 'application/pdf' | 'image/png' | 'image/jpeg'
const EXTENSION: Record<FileType, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' }

/** The type the bytes really are, from their signature; the name and the browser's media type are not trusted. */
export function sniffType(bytes: Uint8Array): FileType | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf' // %PDF-
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  return null
}

export const sha256Hex = (bytes: Uint8Array): Hex => `0x${createHash('sha256').update(bytes).digest('hex')}`

/** The AES-256 key from FILES_KEY (at least 32 bytes of secret), stretched with HKDF-SHA256. */
export function filesKeyFrom(secret: string | undefined): Buffer {
  if (!secret || Buffer.byteLength(secret, 'utf8') < MIN_FILES_KEY_BYTES)
    throw new Error(`FILES_KEY minimal ${MIN_FILES_KEY_BYTES} byte (kunci enkripsi berkas)`)
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), 'elise-campus-files', 'aes-256-gcm v1', 32))
}

const MAGIC = Buffer.from('ELF1')
const aadOf = (program: string, sha: Hex) => Buffer.from(`${program}\n${sha.toLowerCase()}`, 'utf8')

/** MAGIC ‖ IV (12) ‖ tag (16) ‖ ciphertext. The program and hash are authenticated, so a blob can't be swapped in. */
export function sealFile(key: Buffer, program: string, sha: Hex, plain: Uint8Array): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aadOf(program, sha))
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
}

export function openFile(key: Buffer, program: string, sha: Hex, blob: Buffer): Buffer {
  if (blob.length < 32 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error('berkas terenkripsi rusak')
  const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16))
  decipher.setAAD(aadOf(program, sha))
  decipher.setAuthTag(blob.subarray(16, 32))
  return Buffer.concat([decipher.update(blob.subarray(32)), decipher.final()])
}

/** Grade records (YUDISIUM and the reserved per-context records excluded) added, removed or changed between two snapshots of a semester. */
export function changedGrades(
  before: { nim: string; courseCode: string; letterGrade: string; score: number | string }[],
  after: typeof before,
): number {
  const grades = (rs: typeof before) =>
    new Map(rs.filter(isCourseRecord).map(r => [`${r.nim}|${r.courseCode}`, `${r.letterGrade}|${Number(r.score)}`]))
  const a = grades(before)
  const b = grades(after)
  let n = 0
  for (const [k, v] of b) if (a.get(k) !== v) n++
  for (const k of a.keys()) if (!b.has(k)) n++
  return n
}

/** What the chain says about one of this program's documents. */
export type ChainDocument = { kind: number; recordedAt: number; revoked: boolean; reasonHash: Hex; issuer: Hex }

/** The writes and reads on DocumentRegistry, with this program's campus key. Injectable for tests. */
export type Notary = {
  record(sha: Hex, kind: DocumentKind, ref: Hex): Promise<Hex>
  revoke(sha: Hex, reasonHash: Hex): Promise<Hex>
  read(sha: Hex): Promise<ChainDocument | null>
}

export function chainNotary(opts: { conn: Connection; account: PrivateKeyAccount; registry: Hex; programId: Hex }): Notary {
  const reg = { address: opts.registry, abi: documentRegistryAbi } as const
  const { conn, account, programId } = opts
  return {
    record: async (sha, kind, ref) =>
      (await send(conn, account, { ...reg, functionName: 'record', args: [programId, sha, kind, ref] })).hash,
    revoke: async (sha, reasonHash) =>
      (await send(conn, account, { ...reg, functionName: 'revoke', args: [programId, sha, reasonHash] })).hash,
    async read(sha) {
      const d = await conn.client.readContract({ ...reg, functionName: 'document', args: [programId, sha] })
      if (d.recordedAt === 0n) return null
      return { kind: d.kind, recordedAt: Number(d.recordedAt), revoked: d.revoked, reasonHash: d.reasonHash, issuer: d.issuer }
    },
  }
}

export type DocumentRow = {
  id: number
  program: string
  sha256: Hex
  kind: DocumentKind
  name: string
  mime: FileType
  size: number
  note: string
  /** the record it supports: "revision:<program>:<semester>", "yudisium:<program>:<semester>:<nim>", or '' */
  context: string
  ref: Hex
  /** 32 random bytes salting `ref`; null for an archive document (no context) and for rows recorded before refs were salted */
  ref_salt: Hex | null
  semester: number | null
  nim: string | null
  report_id: number | null
  uploaded_by: string
  state: 'recording' | 'recorded' | 'failed'
  record_tx: Hex | null
  error: string | null
  revoked_reason: string | null
  revoke_tx: Hex | null
  revoked_at: string | null
  created_at: string
  updated_at: string
}

export type RevisionRow = {
  program: string
  semester: number
  report_id: number
  changed: number
  evidence: Hex | null
  created_at: string
}

function openDocumentDb(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'documents.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    create table if not exists documents(
      id integer primary key autoincrement, program text not null, sha256 text not null, kind integer not null,
      name text not null, mime text not null, size integer not null, note text not null, context text not null, ref text not null,
      semester integer, nim text, report_id integer, uploaded_by text not null, state text not null, record_tx text, error text,
      revoked_reason text, revoke_tx text, revoked_at text, created_at text not null, updated_at text not null,
      unique(program, sha256));
    create table if not exists revisions(
      program text not null, semester integer not null, report_id integer not null, changed integer not null, evidence text,
      created_at text not null, primary key(program, report_id));`)
  // databases created before refs were salted: add the column, older rows keep a null salt (their ref stays as recorded)
  const columns = db.prepare('pragma table_info(documents)').all() as { name: string }[]
  if (!columns.some(c => c.name === 'ref_salt')) db.exec('alter table documents add column ref_salt text')
  return db
}

/**
 * The on-chain `ref` of a document supporting `context`: keccak256(utf8(context) ‖ salt). Without the salt a context
 * that names a student ("yudisium:<prodi>:<semester>:<nim>") could be found by hashing every NIM of a cohort. The
 * campus can still prove the binding by showing the context and the salt. An archive document (no context) has ref 0.
 */
export const refOf = (context: string, salt: Hex): Hex => (context ? keccak256(concat([toHex(context), salt])) : zeroHash)

/** Encrypted blobs on disk under `dataDir/<folder>` (or in memory for ':memory:'), named by the file's hash. */
export function blobStore(dataDir: string, folder = 'files') {
  if (dataDir === ':memory:') {
    const m = new Map<string, Buffer>()
    return { put: (sha: Hex, b: Buffer) => void m.set(sha, b), get: (sha: Hex) => m.get(sha) ?? null, path: (_: Hex) => null }
  }
  const dir = join(dataDir, folder)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = (sha: Hex) => join(dir, `${sha.slice(2).toLowerCase()}.enc`)
  return {
    put(sha: Hex, b: Buffer) {
      const tmp = `${path(sha)}.${process.pid}.tmp`
      writeFileSync(tmp, b, { mode: 0o600 })
      renameSync(tmp, path(sha))
    },
    get: (sha: Hex) => (existsSync(path(sha)) ? readFileSync(path(sha)) : null),
    path,
  }
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/
const shaIn = (v: unknown): Hex => {
  if (typeof v !== 'string' || !HEX32.test(v.startsWith('0x') ? v : `0x${v}`)) throw fail(400, 'SHA-256 tidak valid')
  return (v.startsWith('0x') ? v : `0x${v}`).toLowerCase() as Hex
}
const semesterIn = (v: unknown) => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  if (!Number.isInteger(n) || (n as number) <= 0 || (n as number) > 0xffffffff) throw fail(400, 'semester tidak valid')
  return n as number
}
/** A display name only: no directories, no control characters, at most 160 characters. */
const cleanName = (raw: string, type: FileType) => {
  const base = raw.split(/[\\/]/).pop() ?? ''
  const name = [...base]
    .filter(ch => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f && ch !== '"')
    .join('')
    .trim()
    .slice(0, 160)
  return name || `dokumen.${EXTENSION[type]}`
}

function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

export type UploadInput = {
  file: Uint8Array
  name: string
  kind: unknown
  note?: unknown
  semester?: unknown
  nim?: unknown
  uploadedBy: string
}

export type DocumentsOptions = { program: string; filesKey: string; dataDir: string; notary: Notary }

export function createDocuments(opts: DocumentsOptions) {
  const { program, notary } = opts
  const key = filesKeyFrom(opts.filesKey)
  const db = openDocumentDb(opts.dataDir)
  const blobs = blobStore(opts.dataDir)
  const exclusive = serial()
  const now = () => new Date().toISOString()

  const row = (sha: Hex) =>
    db.prepare('select * from documents where program = ? and sha256 = ?').get(program, sha) as DocumentRow | undefined
  const setState = (sha: Hex, state: DocumentRow['state'], extra: { record_tx?: Hex | null; error?: string | null } = {}) =>
    db
      .prepare(
        'update documents set state = ?, record_tx = coalesce(?, record_tx), error = ?, updated_at = ? where program = ? and sha256 = ?',
      )
      .run(state, extra.record_tx ?? null, extra.error ?? null, now(), program, sha)

  /** Sends record(); a hash the chain already holds for this program (a lost receipt, a lost database) is adopted. */
  async function notarize(d: DocumentRow) {
    try {
      const tx = await notary.record(d.sha256, d.kind, d.ref)
      setState(d.sha256, 'recorded', { record_tx: tx })
    } catch (e) {
      const name = revertName(e)
      if (name === 'AlreadyRecorded' || (await notary.read(d.sha256).catch(() => null))) {
        setState(d.sha256, 'recorded')
        return
      }
      setState(d.sha256, 'failed', { error: name ?? (e as Error).message })
      if (name === 'AnchorPaused') throw fail(409, 'Anchor sedang dijeda: pencatatan dokumen berhenti sementara')
      if (name === 'NotProgramIssuer') throw fail(409, 'Kunci kampus ini bukan kunci prodi yang berlaku di chain')
      throw e
    }
  }

  function context(kind: DocumentKind, semesterRaw: unknown, nimRaw: unknown) {
    if (kind === DOCUMENT_KIND.BUKTI_REVISI) {
      const semester = semesterIn(semesterRaw)
      return { context: `revision:${program}:${semester}`, semester, nim: null }
    }
    if (kind === DOCUMENT_KIND.SK_YUDISIUM) {
      const semester = semesterIn(semesterRaw)
      const nim = typeof nimRaw === 'string' ? nimRaw.trim().slice(0, 40) : ''
      if (!nim) throw fail(400, 'SK yudisium wajib menyebut NIM mahasiswanya')
      return { context: `yudisium:${program}:${semester}:${nim}`, semester, nim }
    }
    return { context: '', semester: null, nim: null }
  }

  /** Validate, encrypt, store, notarize. The same bytes again return the existing document (`created: false`). */
  function upload(input: UploadInput) {
    const kind = Number(input.kind)
    if (!Number.isInteger(kind) || kind < 1 || kind > 5) throw fail(400, 'Jenis dokumen tidak dikenal')
    const bytes = input.file
    if (bytes.byteLength === 0) throw fail(400, 'Berkas kosong')
    if (bytes.byteLength > MAX_FILE_BYTES) throw fail(413, 'Berkas lebih dari 5 MB')
    const mime = sniffType(bytes)
    if (!mime) throw fail(415, 'Hanya PDF, PNG, atau JPEG yang diterima (dicek dari isi berkas, bukan nama)')
    const note = typeof input.note === 'string' ? input.note.trim().slice(0, 500) : ''
    const ctx = context(kind as DocumentKind, input.semester, input.nim)
    const sha = sha256Hex(bytes)
    return exclusive(async () => {
      const existing = row(sha)
      if (existing?.state === 'recorded') return { document: view(existing), created: false }
      if (!existing) {
        blobs.put(sha, sealFile(key, program, sha, bytes))
        const t = now()
        const salt = ctx.context ? toHex(randomBytes(32)) : null
        db.prepare(`insert into documents(program, sha256, kind, name, mime, size, note, context, ref, ref_salt, semester, nim, uploaded_by, state, created_at, updated_at)
                    values (?,?,?,?,?,?,?,?,?,?,?,?,?,'recording',?,?)`).run(
          program,
          sha,
          kind,
          cleanName(input.name, mime),
          mime,
          bytes.byteLength,
          note,
          ctx.context,
          salt ? refOf(ctx.context, salt) : zeroHash,
          salt,
          ctx.semester,
          ctx.nim,
          input.uploadedBy,
          t,
          t,
        )
      } else if (!blobs.get(sha)) {
        blobs.put(sha, sealFile(key, program, sha, bytes))
      }
      await notarize(row(sha) as DocumentRow)
      return { document: view(row(sha) as DocumentRow), created: !existing }
    })
  }

  const view = (d: DocumentRow) => ({
    sha256: d.sha256,
    kind: d.kind,
    name: d.name,
    mime: d.mime,
    size: d.size,
    note: d.note,
    context: d.context,
    ref: d.ref,
    refSalt: d.ref_salt ?? null,
    semester: d.semester,
    nim: d.nim,
    reportId: d.report_id,
    uploadedBy: d.uploaded_by,
    state: d.state,
    recordTx: d.record_tx,
    error: d.error,
    revoked: d.revoked_reason ? { reason: d.revoked_reason, tx: d.revoke_tx, at: d.revoked_at } : null,
    createdAt: d.created_at,
  })

  /** Every document of the program, newest first, with what the chain says about it now. */
  async function list() {
    const rows = db.prepare('select * from documents where program = ? order by id desc').all(program) as DocumentRow[]
    return Promise.all(
      rows.map(async d => {
        const chain = await notary.read(d.sha256).then(
          c => (c ? { recordedAt: c.recordedAt, revoked: c.revoked, reasonHash: c.reasonHash } : null),
          () => undefined,
        )
        const onChain = chain === undefined ? 'UNKNOWN' : chain === null ? 'NONE' : chain.revoked ? 'REVOKED' : 'RECORDED'
        return { ...view(d), onChain, recordedAt: chain?.recordedAt ?? null }
      }),
    )
  }

  /** The decrypted file, checked against its hash. Undefined when this program has no such document. */
  function file(shaRaw: unknown) {
    let sha: Hex
    try {
      sha = shaIn(shaRaw)
    } catch {
      return undefined
    }
    const d = row(sha)
    const blob = d && blobs.get(sha)
    if (!d || !blob) return undefined
    const bytes = openFile(key, program, sha, blob)
    if (sha256Hex(bytes) !== sha) throw new Error('isi berkas tidak cocok dengan hash-nya')
    return { bytes, mime: d.mime, name: d.name }
  }

  function revoke(shaRaw: unknown, reasonRaw: unknown) {
    const sha = shaIn(shaRaw)
    const reason = typeof reasonRaw === 'string' ? reasonRaw.trim().slice(0, 1000) : ''
    if (!reason) throw fail(400, 'Pencabutan wajib disertai alasan')
    return exclusive(async () => {
      const d = row(sha)
      if (!d) throw fail(404, 'Dokumen tidak ditemukan di kampus ini')
      if (d.state !== 'recorded') throw fail(409, 'Dokumen ini belum tercatat di chain')
      if (d.revoked_reason) throw fail(409, 'Dokumen ini sudah dicabut')
      const reasonHash = keccak256(toHex(reason))
      let tx: Hex
      try {
        tx = await notary.revoke(sha, reasonHash)
      } catch (e) {
        if (revertName(e) === 'AnchorPaused') throw fail(409, 'Anchor sedang dijeda: pencabutan dokumen berhenti sementara')
        throw e
      }
      db.prepare(
        'update documents set revoked_reason = ?, revoke_tx = ?, revoked_at = ?, updated_at = ? where program = ? and sha256 = ?',
      ).run(reason, tx, now(), now(), program, sha)
      return { sha256: sha, reasonHash, tx }
    })
  }

  /** A recorded, unrevoked document of `kind` uploaded for `context`, or a 409 saying why it can't be used. */
  function usable(shaRaw: unknown, kind: DocumentKind, ctx: string, label: string) {
    const sha = shaIn(shaRaw)
    const d = row(sha)
    if (!d) throw fail(404, `${label}: dokumen tidak ditemukan di kampus ini`)
    if (d.state !== 'recorded') throw fail(409, `${label}: dokumen belum tercatat di chain`)
    if (d.revoked_reason) throw fail(409, `${label}: dokumen sudah dicabut`)
    if (d.kind !== kind) throw fail(409, `${label}: berkas ini tercatat sebagai jenis dokumen lain`)
    if (d.context !== ctx) throw fail(409, `${label}: dokumen diunggah untuk keperluan lain`)
    return sha
  }

  return {
    upload,
    list,
    file,
    revoke,
    get: (sha: unknown) => {
      const d = row(shaIn(sha))
      return d ? view(d) : undefined
    },
    /** Evidence for a revision report of `semester`: checked before the report is sent. */
    evidenceFor: (sha: unknown, semester: number) =>
      usable(sha, DOCUMENT_KIND.BUKTI_REVISI, `revision:${program}:${semester}`, 'Bukti revisi'),
    /** SK for one student's yudisium in `semester`: checked before SIAKAD is told. */
    skFor: (sha: unknown, semester: number, nim: string) =>
      usable(sha, DOCUMENT_KIND.SK_YUDISIUM, `yudisium:${program}:${semester}:${nim}`, 'SK yudisium'),
    /** A revision report was sent: remember how many grades it changed and the evidence it carried (if any). */
    noteRevision(r: { semester: number; reportId: number; changed: number; evidence: Hex | null }) {
      db.prepare('insert or replace into revisions values (?,?,?,?,?,?)').run(program, r.semester, r.reportId, r.changed, r.evidence, now())
      if (r.evidence)
        db.prepare('update documents set report_id = ?, updated_at = ? where program = ? and sha256 = ?').run(
          r.reportId,
          now(),
          program,
          r.evidence,
        )
    },
    /** Per revision report: grades changed after the first report, and whether evidence was attached. No file access. */
    summary() {
      const revisions = db.prepare('select * from revisions where program = ? order by report_id').all(program) as RevisionRow[]
      const changedRevisions = revisions.filter(r => r.changed > 0)
      const without = changedRevisions.filter(r => !r.evidence)
      return {
        program,
        revisions: changedRevisions.length,
        changedGrades: changedRevisions.reduce((t, r) => t + r.changed, 0),
        revisionsWithoutEvidence: without.length,
        changedWithoutEvidence: without.reduce((t, r) => t + r.changed, 0),
        bySemester: revisions.map(r => ({
          semester: r.semester,
          reportId: r.report_id,
          changed: r.changed,
          evidence: r.evidence,
          at: r.created_at,
        })),
      }
    },
    blobPath: (sha: Hex) => blobs.path(sha),
    close: () => db.close(),
  }
}

export type Documents = ReturnType<typeof createDocuments>

const NOT_CONFIGURED = 'Penyimpanan dokumen belum dikonfigurasi (FILES_KEY)'

/** Routes. `docs` is null when the instance has no FILES_KEY (tests of other features): every route then answers 503. */
export function mountDocuments(app: Hono, docs: Documents | null, may: ReturnType<typeof guards>, program: string) {
  const need = () => {
    if (!docs) throw fail(503, NOT_CONFIGURED)
    return docs
  }
  app.post(
    '/documents',
    bodyLimit({ maxSize: MAX_FILE_BYTES + 64 * 1024, onError: c => c.json({ error: 'Berkas lebih dari 5 MB' }, 413) }),
    async c => {
      may.admin(c)
      const d = need()
      const body = await c.req.parseBody().catch(() => {
        throw fail(400, 'Kirim sebagai multipart/form-data dengan field file')
      })
      const f = body.file
      if (!(f instanceof File)) throw fail(400, 'Field file wajib berisi berkas')
      const claims = c.get('claims' as never) as ServiceClaims
      const res = await d.upload({
        file: new Uint8Array(await f.arrayBuffer()),
        name: f.name,
        kind: body.kind,
        note: body.note,
        semester: body.semester,
        nim: body.nim,
        uploadedBy: claims.sub,
      })
      return c.json({ ...res.document, created: res.created }, res.created ? 201 : 200)
    },
  )
  app.get('/documents', async c => {
    may.staff(c)
    return c.json(await need().list())
  })
  app.get('/documents/summary', c => {
    may.staffOrGovernment(c)
    return c.json(need().summary())
  })
  app.get('/documents/:sha', c => {
    // the file itself: this program's staff only; to anyone else it does not exist
    if (!staffOf(c, program)) throw fail(404, 'Dokumen tidak ditemukan')
    const f = need().file(c.req.param('sha'))
    if (!f) throw fail(404, 'Dokumen tidak ditemukan')
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        'content-type': f.mime,
        'content-length': String(f.bytes.length),
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  })
  app.post('/documents/:sha/revoke', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { reason?: unknown }
    return c.json(await need().revoke(c.req.param('sha'), b.reason))
  })
}

const staffOf = (c: Context, program: string) => {
  const k = c.get('claims' as never) as ServiceClaims | undefined
  return !!k && isStaffOf(k, program)
}

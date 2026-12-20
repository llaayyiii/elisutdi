// Pas foto for the KTM: the student uploads one (JPEG or PNG by its bytes, at most 2 MB, already cropped to 3:4 in the
// browser), the campus approves or rejects it with a reason, and the next card issued (or renewed) for that student
// carries the approved photo's SHA-256 as its `foto` digest. The photo is stored encrypted like campus documents
// (AES-256-GCM under FILES_KEY, bound to the program and NIM) and is served only to its student and this program's
// staff; it is never public and never on-chain.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isStaffOf, type ServiceClaims } from '@elise/service-auth'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Hex } from 'viem'
import type { guards } from './auth.ts'
import { blobStore, filesKeyFrom, openFile, sealFile, sha256Hex, sniffType } from './documents.ts'
import { fail } from './errors.ts'

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024
/** Pas foto 3 × 4: width / height, with a little room for rounding in the browser's resize. */
export const PHOTO_RATIO = 3 / 4
const RATIO_TOLERANCE = 0.02
export const MIN_PHOTO = { width: 240, height: 320 }
export const MAX_PHOTO = { width: 3000, height: 4000 }

export type PhotoType = 'image/jpeg' | 'image/png'

/** Width and height from the image header (PNG IHDR, JPEG SOFn); null when the file is not a readable image. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const type = sniffType(bytes)
  const u16 = (i: number) => ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0)
  if (type === 'image/png') {
    if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null
    const u32 = (i: number) =>
      (((bytes[i] ?? 0) << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0
    return { width: u32(16), height: u32(20) }
  }
  if (type !== 'image/jpeg') return null
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null
    const marker = bytes[i + 1] as number
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2
      continue
    }
    const length = u16(i + 2)
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: u16(i + 5), width: u16(i + 7) }
    if (marker === 0xda || length < 2) return null
    i += 2 + length
  }
  return null
}

/** Why these bytes can't be a pas foto, or null. */
export function photoProblem(bytes: Uint8Array): { status: number; message: string } | null {
  if (bytes.byteLength === 0) return { status: 400, message: 'Berkas kosong' }
  if (bytes.byteLength > MAX_PHOTO_BYTES) return { status: 413, message: 'Foto lebih dari 2 MB' }
  const type = sniffType(bytes)
  if (type !== 'image/jpeg' && type !== 'image/png')
    return { status: 415, message: 'Hanya JPEG atau PNG yang diterima (dicek dari isi berkas, bukan nama)' }
  const size = imageSize(bytes)
  if (!size) return { status: 415, message: 'Ukuran gambar tidak terbaca' }
  if (size.width < MIN_PHOTO.width || size.height < MIN_PHOTO.height)
    return { status: 400, message: `Foto terlalu kecil (minimal ${MIN_PHOTO.width} × ${MIN_PHOTO.height} piksel)` }
  if (size.width > MAX_PHOTO.width || size.height > MAX_PHOTO.height)
    return { status: 400, message: `Foto terlalu besar (maksimal ${MAX_PHOTO.width} × ${MAX_PHOTO.height} piksel)` }
  if (Math.abs(size.width / size.height - PHOTO_RATIO) > RATIO_TOLERANCE)
    return { status: 400, message: 'Foto harus berbingkai 3 × 4 (potong dulu di halaman KTM)' }
  return null
}

export type PhotoState = 'pending' | 'approved' | 'rejected' | 'superseded'

export type PhotoRow = {
  id: number
  program: string
  nim: string
  sha256: Hex
  mime: PhotoType
  size: number
  width: number
  height: number
  state: PhotoState
  reason: string | null
  uploaded_by: string
  decided_by: string | null
  decided_at: string | null
  created_at: string
}

export type PhotoView = {
  id: number
  nim: string
  sha256: Hex
  mime: PhotoType
  size: number
  width: number
  height: number
  state: PhotoState
  reason: string | null
  uploadedBy: string
  decidedBy: string | null
  decidedAt: string | null
  createdAt: string
}

const view = (r: PhotoRow): PhotoView => ({
  id: r.id,
  nim: r.nim,
  sha256: r.sha256,
  mime: r.mime,
  size: r.size,
  width: r.width,
  height: r.height,
  state: r.state,
  reason: r.reason,
  uploadedBy: r.uploaded_by,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at,
  createdAt: r.created_at,
})

/** The reference a card row keeps instead of the photo itself. */
export const PHOTO_REF = 'foto:'

export function createPhotos(opts: { program: string; filesKey: string; dataDir: string }) {
  const { program } = opts
  const key = filesKeyFrom(opts.filesKey)
  let path = ':memory:'
  if (opts.dataDir !== ':memory:') {
    mkdirSync(opts.dataDir, { recursive: true })
    path = join(opts.dataDir, 'photos.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists photos(
    id integer primary key autoincrement, program text not null, nim text not null, sha256 text not null, mime text not null,
    size integer not null, width integer not null, height integer not null, state text not null, reason text,
    uploaded_by text not null, decided_by text, decided_at text, created_at text not null)`)
  const blobs = blobStore(opts.dataDir, 'photos')
  const now = () => new Date().toISOString()
  // bound to the student: a blob can't be moved to another NIM or program without failing to decrypt
  const scope = (nim: string) => `${program}/foto/${nim}`
  // blobs are named per student, so the same bytes from two students never share (and overwrite) one file
  const blobId = (nim: string, sha: Hex) => sha256Hex(new TextEncoder().encode(`${scope(nim)}:${sha}`))
  const byId = (id: number) => db.prepare('select * from photos where program = ? and id = ?').get(program, id) as PhotoRow | undefined

  function row(idIn: unknown) {
    const id = Number(idIn)
    const r = Number.isInteger(id) && id > 0 ? byId(id) : undefined
    if (!r) throw fail(404, 'Foto tidak ditemukan')
    return r
  }

  function bytesOf(r: PhotoRow) {
    const blob = blobs.get(blobId(r.nim, r.sha256))
    if (!blob) throw new Error(`berkas foto #${r.id} hilang`)
    const bytes = openFile(key, scope(r.nim), r.sha256, blob)
    if (sha256Hex(bytes) !== r.sha256) throw new Error('isi foto tidak cocok dengan hash-nya')
    return bytes
  }

  return {
    /** A new photo for the student's own NIM; an older one still waiting for review is replaced by it. */
    upload(input: { nim: string; bytes: Uint8Array; by: string }) {
      const problem = photoProblem(input.bytes)
      if (problem) throw fail(problem.status, problem.message)
      const size = imageSize(input.bytes) as { width: number; height: number }
      const sha = sha256Hex(input.bytes)
      blobs.put(blobId(input.nim, sha), sealFile(key, scope(input.nim), sha, input.bytes))
      const t = now()
      db.exec('begin immediate')
      try {
        db.prepare("update photos set state = 'superseded', decided_at = ? where program = ? and nim = ? and state = 'pending'").run(
          t,
          program,
          input.nim,
        )
        const res = db
          .prepare(
            "insert into photos(program, nim, sha256, mime, size, width, height, state, uploaded_by, created_at) values (?,?,?,?,?,?,?,'pending',?,?)",
          )
          .run(program, input.nim, sha, sniffType(input.bytes) as string, input.bytes.byteLength, size.width, size.height, input.by, t)
        db.exec('commit')
        return view(byId(Number(res.lastInsertRowid)) as PhotoRow)
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    },
    /** Newest first; pending ones are what the campus has to review. */
    list: (nim?: string) =>
      (nim
        ? db.prepare('select * from photos where program = ? and nim = ? order by id desc').all(program, nim)
        : db.prepare('select * from photos where program = ? order by id desc').all(program)
      ).map(r => view(r as PhotoRow)),
    nimOf: (id: unknown) => row(id).nim,
    file(id: unknown) {
      const r = row(id)
      return { bytes: bytesOf(r), mime: r.mime, nim: r.nim, sha256: r.sha256 }
    },
    approve(id: unknown, by: string) {
      const r = row(id)
      if (r.state !== 'pending') throw fail(409, 'Foto ini sudah diputuskan atau sudah diganti foto yang lebih baru')
      const t = now()
      db.exec('begin immediate')
      try {
        db.prepare("update photos set state = 'superseded' where program = ? and nim = ? and state = 'approved'").run(program, r.nim)
        db.prepare("update photos set state = 'approved', decided_by = ?, decided_at = ? where id = ?").run(by, t, r.id)
        db.exec('commit')
      } catch (e) {
        db.exec('rollback')
        throw e
      }
      return view(byId(r.id) as PhotoRow)
    },
    reject(id: unknown, reasonIn: unknown, by: string) {
      const reason = typeof reasonIn === 'string' ? reasonIn.trim().slice(0, 500) : ''
      if (!reason) throw fail(400, 'Penolakan wajib disertai alasan')
      const r = row(id)
      if (r.state !== 'pending') throw fail(409, 'Foto ini sudah diputuskan atau sudah diganti foto yang lebih baru')
      db.prepare("update photos set state = 'rejected', reason = ?, decided_by = ?, decided_at = ? where id = ?").run(
        reason,
        by,
        now(),
        r.id,
      )
      return view(byId(r.id) as PhotoRow)
    },
    /** The student's approved photo, decrypted and checked, or null (the card then uses SIAKAD's pas foto). */
    approvedFor(nim: string) {
      const r = db
        .prepare("select * from photos where program = ? and nim = ? and state = 'approved' order by id desc limit 1")
        .get(program, nim) as PhotoRow | undefined
      return r ? { id: r.id, sha256: r.sha256, mime: r.mime, bytes: bytesOf(r) } : null
    },
    /** A card row's `foto:<id>` reference as a data URL for the holder package. */
    dataUrl(ref: string) {
      const r = byId(Number(ref.slice(PHOTO_REF.length)))
      if (!r) return null
      return `data:${r.mime};base64,${Buffer.from(bytesOf(r)).toString('base64')}`
    },
    blobPath: (nim: string, sha: Hex) => blobs.path(blobId(nim, sha)),
    close: () => db.close(),
  }
}

export type Photos = ReturnType<typeof createPhotos>

const NOT_CONFIGURED = 'Penyimpanan foto belum dikonfigurasi (FILES_KEY)'

export function mountPhotos(app: Hono, photos: Photos | null, may: ReturnType<typeof guards>, program: string) {
  const need = () => {
    if (!photos) throw fail(503, NOT_CONFIGURED)
    return photos
  }
  const claims = (c: Context) => c.get('claims' as never) as ServiceClaims
  app.post(
    '/photos',
    bodyLimit({ maxSize: MAX_PHOTO_BYTES + 64 * 1024, onError: c => c.json({ error: 'Foto lebih dari 2 MB' }, 413) }),
    async c => {
      const k = claims(c)
      // only the student, for their own NIM (from the token, never from the form)
      if (!(k?.role === 'mahasiswa' && k.program === program && k.nim)) throw fail(403, 'Hanya mahasiswa prodi ini untuk fotonya sendiri')
      const p = need()
      const body = await c.req.parseBody().catch(() => {
        throw fail(400, 'Kirim sebagai multipart/form-data dengan field file')
      })
      const f = body.file
      if (!(f instanceof File)) throw fail(400, 'Field file wajib berisi foto')
      return c.json(p.upload({ nim: k.nim, bytes: new Uint8Array(await f.arrayBuffer()), by: k.sub }), 201)
    },
  )
  app.get('/photos', c => {
    const scope = may.listScope(c)
    return c.json(need().list(scope === 'all' ? undefined : scope.nim))
  })
  app.get('/photos/:id/file', c => {
    const k = claims(c)
    const p = need()
    // the photo itself: its student and this program's staff; to anyone else it does not exist
    let nim: string
    try {
      nim = p.nimOf(c.req.param('id'))
    } catch {
      throw fail(404, 'Foto tidak ditemukan')
    }
    const mine = k?.role === 'mahasiswa' && k.program === program && k.nim === nim
    if (!(k && (isStaffOf(k, program) || mine))) throw fail(404, 'Foto tidak ditemukan')
    const f = p.file(c.req.param('id'))
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        'content-type': f.mime,
        'content-length': String(f.bytes.length),
        'content-disposition': `inline; filename="pas-foto-${nim}.${f.mime === 'image/png' ? 'png' : 'jpg'}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  })
  app.post('/photos/:id/approve', c => {
    may.admin(c)
    return c.json(need().approve(c.req.param('id'), claims(c).sub))
  })
  app.post('/photos/:id/reject', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { reason?: unknown }
    return c.json(need().reject(c.req.param('id'), b.reason, claims(c).sub))
  })
}

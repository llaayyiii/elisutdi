// Demo-mode pas foto storage used ONLY when config().demo === true and the program's campus-adapter is unset.
// Stores cropped 3:4 JPEG/PNG photos in Supabase `public.demo_photos` when Supabase is configured and the table
// exists; falls back to an ephemeral in-memory store on globalThis so uploads still work before the table is created.
// Keeps the exact same authorization rules: students only access their own photos, campus staff only their program's.
import { createHash } from 'node:crypto'
import { config } from './config.ts'
import { supabaseHeaders } from './db-supabase.ts'
import { demoPhotos, KSA } from './demo-mode.ts'
import type { PortalUser } from './permissions.ts'
import type { Photo, PhotoState } from './photos.ts'
import type { Result } from './services.ts'

const PHOTO_SIZE = { width: 600, height: 800 } as const

type StoredPhoto = Photo & { program: string; dataBase64: string }

const GLOBAL_KEY = '__eliseDemoPhotosStore'
const FIRST_ID = 100
const TIMEOUT_MS = 10_000

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png'])
const DEMO_SVG_BYTES = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="#dbeafe"/><circle cx="300" cy="290" r="120" fill="#60a5fa"/><path d="M120 720c20-165 110-250 180-250s160 85 180 250z" fill="#3b82f6"/></svg>',
  'utf8',
)

function memoryStore(): { nextId: number; rows: StoredPhoto[] } {
  const g = globalThis as Record<string, unknown>
  if (!g[GLOBAL_KEY]) g[GLOBAL_KEY] = { nextId: FIRST_ID, rows: [] }
  return g[GLOBAL_KEY] as { nextId: number; rows: StoredPhoto[] }
}

const stripData = ({ program: _p, dataBase64: _d, ...photo }: StoredPhoto): Photo => photo

const canSee = (user: PortalUser, row: { program: string; nim: string }) => {
  if (user.program !== row.program) return false
  if (user.role === 'mahasiswa') return user.nim === row.nim
  return user.role === 'admin' || user.role === 'dosen'
}

const MIME_MAP = (raw: string): 'image/jpeg' | 'image/png' => (raw === 'image/png' ? 'image/png' : 'image/jpeg')

function rowFromDb(r: Record<string, unknown>): StoredPhoto {
  return {
    id: Number(r.id),
    program: String(r.program),
    nim: String(r.nim),
    sha256: String(r.sha256),
    mime: MIME_MAP(String(r.mime)),
    size: Number(r.size),
    width: Number(r.width),
    height: Number(r.height),
    state: String(r.state) as PhotoState,
    reason: (r.reason as string | null) ?? null,
    uploadedBy: String(r.uploaded_by),
    decidedBy: (r.decided_by as string | null) ?? null,
    decidedAt: (r.decided_at as string | null) ?? null,
    createdAt: String(r.created_at),
    dataBase64: String(r.data_base64 ?? ''),
  }
}

async function sbRequest<T>(method: string, path: string, body?: unknown, prefer?: string): Promise<T | 'missing-table'> {
  const sb = config().supabase
  if (!sb) return 'missing-table'
  const res = await fetch(`${sb.url}/rest/v1${path}`, {
    method,
    headers: supabaseHeaders(sb.serviceKey, {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
    }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    const text = await res.text()
    if (text.includes('PGRST205') || text.includes('42P01')) return 'missing-table'
    throw new Error(`Supabase photo error ${res.status}: ${text}`)
  }
  if (res.status === 204) return undefined as T
  const txt = await res.text()
  return (txt ? JSON.parse(txt) : undefined) as T
}

const SELECT_META = 'id,program,nim,sha256,mime,size,width,height,state,reason,uploaded_by,decided_by,decided_at,created_at'
const SELECT_FULL = `${SELECT_META},data_base64`

export async function listDemoPhotos(user: PortalUser): Promise<Photo[]> {
  const program = user.program ?? ''
  const seeded = demoPhotos(user)
  let uploaded: Photo[] = []

  const q = new URLSearchParams({
    select: SELECT_META,
    program: `eq.${program}`,
    ...(user.role === 'mahasiswa' ? { nim: `eq.${user.nim ?? ''}` } : {}),
    order: 'id.desc',
  })
  try {
    const rows = await sbRequest<Record<string, unknown>[]>('GET', `/demo_photos?${q.toString()}`)
    if (rows !== 'missing-table') {
      uploaded = rows.map(r => stripData(rowFromDb(r)))
      return [...uploaded, ...seeded]
    }
  } catch {
    // fall back to in-memory store below
  }
  uploaded = memoryStore()
    .rows.filter(r => canSee(user, r))
    .sort((a, b) => b.id - a.id)
    .map(stripData)
  return [...uploaded, ...seeded]
}

export async function uploadDemoPhoto(user: PortalUser, file: Blob): Promise<Result<Photo>> {
  if (user.role !== 'mahasiswa' || !user.program || !user.nim)
    return { ok: false, status: 403, error: 'Hanya mahasiswa yang dapat mengunggah pas foto.' }
  const mime = ALLOWED_MIMES.has(file.type) ? (file.type as 'image/jpeg' | 'image/png') : 'image/jpeg'
  const bytes = Buffer.from(await file.arrayBuffer())
  if (bytes.length === 0) return { ok: false, status: 400, error: 'Berkas foto kosong.' }
  const sha256 = `0x${createHash('sha256').update(bytes).digest('hex')}`
  const dataBase64 = bytes.toString('base64')
  const createdAt = new Date().toISOString()

  try {
    const inserted = await sbRequest<Record<string, unknown>[]>(
      'POST',
      `/demo_photos?select=${SELECT_META}`,
      {
        program: user.program,
        nim: user.nim,
        sha256,
        mime,
        size: bytes.length,
        width: PHOTO_SIZE.width,
        height: PHOTO_SIZE.height,
        state: 'pending',
        reason: null,
        uploaded_by: user.login,
        decided_by: null,
        decided_at: null,
        created_at: createdAt,
        data_base64: dataBase64,
      },
      'return=representation',
    )
    if (inserted !== 'missing-table' && inserted[0]) return { ok: true, data: stripData(rowFromDb(inserted[0])) }
  } catch {
    // fall back to in-memory store below
  }

  const mem = memoryStore()
  const row: StoredPhoto = {
    id: mem.nextId++,
    program: user.program,
    nim: user.nim,
    sha256,
    mime,
    size: bytes.length,
    width: PHOTO_SIZE.width,
    height: PHOTO_SIZE.height,
    state: 'pending',
    reason: null,
    uploadedBy: user.login,
    decidedBy: null,
    decidedAt: null,
    createdAt,
    dataBase64,
  }
  mem.rows.push(row)
  return { ok: true, data: stripData(row) }
}

export async function decideDemoPhoto(
  user: PortalUser,
  id: number,
  decision: 'approved' | 'rejected',
  reason: string | null = null,
): Promise<Result<Photo>> {
  if (user.role !== 'admin' || !user.program) return { ok: false, status: 403, error: 'Hanya admin prodi yang dapat memeriksa pas foto.' }
  const decidedAt = new Date().toISOString()

  // Seeded placeholder photo #1 for Dimas
  if (id === 1 && user.program === KSA) {
    const base = demoPhotos(user).find(p => p.id === 1)
    if (base) return { ok: true, data: { ...base, state: decision, reason, decidedBy: user.login, decidedAt } }
  }

  try {
    const existing = await sbRequest<Record<string, unknown>[]>(
      'GET',
      `/demo_photos?select=${SELECT_META}&id=eq.${id}&program=eq.${encodeURIComponent(user.program)}&limit=1`,
    )
    if (existing !== 'missing-table') {
      const target = existing[0]
      if (!target) return { ok: false, status: 404, error: 'Pas foto tidak ditemukan.' }
      if (decision === 'approved') {
        await sbRequest<void>(
          'PATCH',
          `/demo_photos?program=eq.${encodeURIComponent(user.program)}&nim=eq.${encodeURIComponent(String(target.nim))}&state=eq.approved`,
          { state: 'superseded' },
          'return=minimal',
        )
      }
      const updated = await sbRequest<Record<string, unknown>[]>(
        'PATCH',
        `/demo_photos?id=eq.${id}&program=eq.${encodeURIComponent(user.program)}&select=${SELECT_META}`,
        { state: decision, reason, decided_by: user.login, decided_at: decidedAt },
        'return=representation',
      )
      if (updated !== 'missing-table' && updated[0]) return { ok: true, data: stripData(rowFromDb(updated[0])) }
    }
  } catch {
    // fall back to in-memory store below
  }

  const mem = memoryStore()
  const row = mem.rows.find(r => r.id === id && r.program === user.program)
  if (!row) return { ok: false, status: 404, error: 'Pas foto tidak ditemukan.' }
  if (decision === 'approved') {
    for (const other of mem.rows) {
      if (other.program === row.program && other.nim === row.nim && other.state === 'approved') other.state = 'superseded'
    }
  }
  row.state = decision
  row.reason = reason
  row.decidedBy = user.login
  row.decidedAt = decidedAt
  return { ok: true, data: stripData(row) }
}

export async function demoPhotoFileResponse(user: PortalUser, id: number): Promise<Response | null> {
  // Seeded placeholder photo #1 for Dimas
  if (id === 1 && user.program === KSA && (user.role !== 'mahasiswa' || user.nim === '2305110003')) {
    return new Response(DEMO_SVG_BYTES, {
      status: 200,
      headers: {
        'content-type': 'image/svg+xml; charset=utf-8',
        'content-length': String(DEMO_SVG_BYTES.length),
        'content-disposition': 'inline; filename="pas-foto-1.svg"',
      },
    })
  }

  try {
    const q = new URLSearchParams({
      select: SELECT_FULL,
      id: `eq.${id}`,
      program: `eq.${user.program ?? ''}`,
      limit: '1',
    })
    const rows = await sbRequest<Record<string, unknown>[]>('GET', `/demo_photos?${q.toString()}`)
    if (rows !== 'missing-table') {
      const r = rows[0] ? rowFromDb(rows[0]) : null
      if (!r || !canSee(user, r)) return null
      const bytes = Buffer.from(r.dataBase64, 'base64')
      const ext = r.mime === 'image/png' ? 'png' : 'jpg'
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': r.mime,
          'content-length': String(bytes.length),
          'content-disposition': `inline; filename="pas-foto-${r.id}.${ext}"`,
        },
      })
    }
  } catch {
    // fall back to in-memory store below
  }

  const row = memoryStore().rows.find(r => r.id === id)
  if (!row || !canSee(user, row)) return null
  const bytes = Buffer.from(row.dataBase64, 'base64')
  const ext = row.mime === 'image/png' ? 'png' : 'jpg'
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': row.mime,
      'content-length': String(bytes.length),
      'content-disposition': `inline; filename="pas-foto-${row.id}.${ext}"`,
    },
  })
}

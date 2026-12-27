// Campus documents through the program's campus-adapter: upload (multipart), list, download, revoke, and the
// government's per-program count of grade revisions without evidence. The portal never stores or reads files itself;
// it forwards them with the signed-in user's service token, and the campus decides again who may see them.
import { campusAudience, signServiceToken } from '@elise/service-auth'
import { campusOf, config } from './config.ts'
import { demoCampusSim, demoDocuments, demoRevisionSummaries, demoSimActive, readOnlyDemoError } from './demo-mode.ts'
import { createT, DEFAULT_LOCALE, type Locale } from './i18n/core.ts'
import { type Messages, messages, type T } from './i18n/messages/index.ts'
import type { PortalUser } from './permissions.ts'
import { type Result, subjectOf } from './services.ts'

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

/** Kinds uploaded from the archive card; 1 and 2 come with a revision or a yudisium. */
export const ARCHIVE_KINDS = [3, 4, 5] as const

export type CampusDocument = {
  sha256: string
  kind: number
  name: string
  mime: 'application/pdf' | 'image/png' | 'image/jpeg'
  size: number
  note: string
  context: string
  ref: string
  semester: number | null
  nim: string | null
  reportId: number | null
  uploadedBy: string
  state: 'recording' | 'recorded' | 'failed'
  recordTx: string | null
  error: string | null
  revoked: { reason: string; tx: string | null; at: string | null } | null
  createdAt: string
  /** DocumentRegistry now: RECORDED, REVOKED, NONE (not on-chain), UNKNOWN (chain unreachable) */
  onChain: 'RECORDED' | 'REVOKED' | 'NONE' | 'UNKNOWN'
  recordedAt: number | null
}

export type RevisionSummary = {
  program: string
  revisions: number
  changedGrades: number
  revisionsWithoutEvidence: number
  changedWithoutEvidence: number
}

const TIMEOUT_MS = 60_000

/** The user's campus-adapter with its token audience, or null when the program has no configured instance. */
export function target(user: PortalUser, program = user.program) {
  const c = campusOf(program)
  return c ? { url: c.url, secret: c.secret, aud: campusAudience(c.program) } : null
}

export async function request(t: NonNullable<ReturnType<typeof target>>, user: PortalUser, path: string, init: RequestInit = {}) {
  const token = signServiceToken(t.secret, { ...subjectOf(user), aud: t.aud }, { ttlSec: 60 })
  return fetch(`${t.url}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

export async function json<T>(t: ReturnType<typeof target>, user: PortalUser, path: string, init?: RequestInit): Promise<Result<T>> {
  const tr = async () => (await import('./i18n/server.ts')).getT()
  if (!t) return { ok: false, status: 503, error: (await tr())('errors.service.noCampus') }
  let res: Response
  try {
    res = await request(t, user, path, init)
  } catch {
    return { ok: false, status: 503, error: (await tr())('errors.service.campusUnreachable') }
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; revert?: string | null }) | null
  if (!res.ok) {
    const tt = await tr()
    const detail = [body?.error, body?.revert ? `(${body.revert})` : ''].join(' ').trim()
    const err = body?.error
      ? tt('errors.service.refused', { detail })
      : `${tt('errors.service.status', { status: res.status })} ${detail}`.trim()
    return { ok: false, status: res.status, error: err }
  }
  return { ok: true, data: body as T }
}

/** Upload fields besides the file: kind, and the semester (and NIM) of the revision or yudisium it supports. */
export type UploadFields = { kind: number; note?: string; semester?: number; nim?: string }

/** Size and emptiness are checked here too, so a refused file never travels further; the type is the campus's call. */
const translatorFor = (locale: Locale): T => createT<Messages>(messages[locale], locale)

/** What is wrong with an uploaded file, in the caller's language (pass the request's `t`), or null. */
export function fileProblem(file: unknown, t: T = translatorFor(DEFAULT_LOCALE)): string | null {
  if (!(file instanceof File) || file.size === 0) return t('errors.file.missing')
  if (file.size > MAX_UPLOAD_BYTES) return t('errors.fileTooLarge', { max: '5 MB' })
  return null
}

/** A file input left empty arrives as a nameless, empty File. */
/** A file the user actually picked. An optional file input left empty can still reach the server action as a zero-byte
 * File with a name, so only a non-empty file counts. */
export const hasFile = (v: FormDataEntryValue | null): v is File => v instanceof File && v.size > 0

export function documentsApi(user: PortalUser) {
  const t = target(user)
  const sim = !t && demoCampusSim(user.program)
  return {
    list: () =>
      t
        ? json<CampusDocument[]>(t, user, '/documents')
        : sim
          ? Promise.resolve<Result<CampusDocument[]>>({ ok: true, data: demoDocuments(user.program ?? '') })
          : json<CampusDocument[]>(t, user, '/documents'),
    upload(file: File, fields: UploadFields) {
      if (!t && sim) return Promise.resolve(readOnlyDemoError<CampusDocument & { created: boolean }>())
      const form = new FormData()
      form.set('file', file, file.name)
      form.set('kind', String(fields.kind))
      if (fields.note) form.set('note', fields.note)
      if (fields.semester) form.set('semester', String(fields.semester))
      if (fields.nim) form.set('nim', fields.nim)
      return json<CampusDocument & { created: boolean }>(t, user, '/documents', { method: 'POST', body: form })
    },
    revoke: (sha: string, reason: string) =>
      !t && sim
        ? Promise.resolve(readOnlyDemoError<{ sha256: string; tx: string }>())
        : json<{ sha256: string; tx: string }>(t, user, `/documents/${encodeURIComponent(sha)}/revoke`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reason }),
          }),
    /** The decrypted file as the campus serves it, or null (not found, not allowed, unreachable). */
    async download(sha: string): Promise<Response | null> {
      if (!t) return null
      try {
        const res = await request(t, user, `/documents/${encodeURIComponent(sha)}`)
        return res.ok ? res : null
      } catch {
        return null
      }
    },
  }
}

/** Every configured campus's revision count, read with the government user's token. No file is ever read. */
export function revisionSummaries(user: PortalUser) {
  if (demoSimActive()) return Promise.resolve(demoRevisionSummaries())
  return Promise.all(
    config().campuses.map(async c => ({
      program: c.program,
      result: await json<RevisionSummary>(target(user, c.program), user, '/documents/summary'),
    })),
  )
}

export const sizeText = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`

/** The verifier's document page: the file is chosen there and hashed in the browser. */
export const verifierDocumentUrl = () => `${config().verifierUrl}dokumen/`

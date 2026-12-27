// The portal's side of services/verify-api: the superadmin issues and revokes employers' API keys; government accounts
// see the keys' usage, the request log (which never holds a package) and the checks students flagged; a student sees
// who checked their own diplomas and KTMs. Server only.
import { VERIFY_API_AUDIENCE } from '@elise/service-auth'
import { type AccessEntry, type CredentialId, type FlagReason, ownCredentials } from './access-log.ts'
import { config } from './config.ts'
import { demoAccessEntries, demoApiKeys, demoApiRequests, demoVerifyApiSim, readOnlyDemoError } from './demo-mode.ts'
import type { PortalUser } from './permissions.ts'
import { call, campusApi, type Result } from './services.ts'

export type ApiKey = {
  id: string
  label: string
  createdAt: string
  createdBy: string
  revokedAt: string | null
  lastUsedAt: string | null
  usage: { requests: number; packages: number; limited: number }
  /** diplomas and KTMs checked with the key (one per credential per request) */
  checks: number
  /** checks students flagged: how many, and the latest (a short credential ref, never the student) */
  flags: { count: number; latest: { at: string; reason: FlagReason; note: string | null; ref: string } | null }
}
export type ApiRequest = {
  id: number
  keyId: string
  at: string
  endpoint: string
  packages: number
  status: number
  outcomes: string[]
  ms: number
}

const none = { ok: false as const, status: 503, error: 'Layanan API verifikasi belum dikonfigurasi (VERIFY_API_URL)' }

export function verifyApi(user: PortalUser) {
  const s = config().verifyApi
  const t = s ? { ...s, aud: VERIFY_API_AUDIENCE } : null
  const sim = !t && demoVerifyApiSim()
  const get = <T>(path: string, fallback?: () => Result<T>): Promise<Result<T>> =>
    t ? call<T>(t, user, 'GET', path) : sim && fallback ? Promise.resolve(fallback()) : Promise.resolve(none)
  const post = <T>(path: string, body: unknown = {}, fallback?: () => Result<T>): Promise<Result<T>> =>
    t ? call<T>(t, user, 'POST', path, body) : sim ? Promise.resolve(fallback ? fallback() : readOnlyDemoError<T>()) : Promise.resolve(none)
  return {
    configured: t !== null || sim,
    /** the public base URL employers call (the service's own URL in a local run) */
    url: s?.url ?? (sim ? 'https://hr-api.example.invalid' : null),
    keys: () => get<ApiKey[]>('/admin/keys', () => ({ ok: true, data: demoApiKeys() })),
    requests: (limit = 50) =>
      get<ApiRequest[]>(`/admin/requests?limit=${limit}`, () => ({ ok: true, data: demoApiRequests().slice(0, limit) })),
    issue: (label: string) => post<ApiKey & { key: string }>('/admin/keys', { label }),
    revoke: (id: string) => post<ApiKey>(`/admin/keys/${encodeURIComponent(id)}/revoke`),
    /** checks of these credentials; the caller passes only the signed-in student's own (see studentAccess) */
    access: (credentials: CredentialId[]) =>
      post<{ retentionDays: number; entries: AccessEntry[] }>('/access/entries', { credentials }, () => ({
        ok: true,
        data: { retentionDays: 365, entries: demoAccessEntries(user) },
      })),
    flag: (id: number, credentials: CredentialId[], reason: FlagReason, note: string) =>
      post<AccessEntry>(`/access/entries/${id}/flag`, { credentials, reason, note }),
  }
}

/** The signed-in student's own credential ids, read from the campus with the student's own token. */
export async function ownCredentialsOf(user: PortalUser): Promise<Result<CredentialId[]>> {
  if (user.role !== 'mahasiswa' || !user.nim) return { ok: false, status: 403, error: 'Hanya mahasiswa' }
  const campus = campusApi(user)
  const [diplomas, cards] = await Promise.all([campus.diplomas(), campus.cards()])
  if (!diplomas.ok) return diplomas
  if (!cards.ok) return cards
  return { ok: true, data: ownCredentials(user.nim, diplomas.data, cards.data) }
}

/** Who checked the signed-in student's diplomas and KTMs through the employer API. */
export async function studentAccess(
  user: PortalUser,
): Promise<Result<{ retentionDays: number; entries: AccessEntry[]; credentials: CredentialId[] }>> {
  const api = verifyApi(user)
  if (!api.configured) return { ...none }
  const own = await ownCredentialsOf(user)
  if (!own.ok) return own
  if (own.data.length === 0) return { ok: true, data: { retentionDays: 365, entries: [], credentials: [] } }
  const res = await api.access(own.data)
  return res.ok ? { ok: true, data: { ...res.data, credentials: own.data } } : res
}

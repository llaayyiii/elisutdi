// Short-lived tokens from the portal to an institution's service: a compact JWT (HS256) signed with the secret that
// portal and service share, one secret per service. The service checks signature, audience and expiry, then decides
// with the claims who may do what. Node-only (node:crypto).
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'

export const ROLES = ['admin', 'dosen', 'mahasiswa', 'pemerintah'] as const
export type Role = (typeof ROLES)[number]

/** Extra rights a government account may carry, decided by the portal (e.g. the governance superadmin). */
export const PERMISSIONS = ['superadmin'] as const
export type Permission = (typeof PERMISSIONS)[number]

/**
 * What a service learns about the caller. `program` for campus staff and students, `nim` for students, `perms` for
 * government accounts with extra rights (only `pemerintah` may carry them).
 */
export type ServiceClaims = {
  sub: string
  role: Role
  program?: string
  nim?: string
  perms?: Permission[]
  aud: string
  iat: number
  exp: number
  jti: string
}

export type TokenSubject = Pick<ServiceClaims, 'sub' | 'role' | 'program' | 'nim' | 'perms'>

/** Longest lifetime a service accepts, whatever the token says. */
export const MAX_TTL_SEC = 300
export const DEFAULT_TTL_SEC = 60
/** Clock difference tolerated between portal and service. */
export const CLOCK_SKEW_SEC = 5
export const MIN_SECRET_LENGTH = 32

export const ATTESTER_AUDIENCE = 'pddikti-attester'
export const BANK_GATEWAY_AUDIENCE = 'bank-gateway'
export const KIP_AUDIENCE = 'kip-service'
export const ANCHORING_AUDIENCE = 'anchoring-job'
export const IDENTITY_AUDIENCE = 'identity-relayer'
export const GOVERNANCE_AUDIENCE = 'governance'
export const AI_ASSISTANT_AUDIENCE = 'ai-assistant'
export const SCANNER_AUDIENCE = 'scanner'
export const VERIFY_API_AUDIENCE = 'verify-api'
export const campusAudience = (program: string) => `campus-adapter:${program}`

/** 401: no valid token. 403: valid token, not allowed. */
export class ServiceAuthError extends Error {
  readonly status: 401 | 403
  constructor(status: 401 | 403, message: string) {
    super(message)
    this.status = status
  }
}

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')

function checkSecret(secret: string) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH)
    throw new Error(`secret layanan minimal ${MIN_SECRET_LENGTH} karakter`)
}

/**
 * The service's own SERVICE_AUTH_SECRET. Missing or shorter than MIN_SECRET_LENGTH is a startup error: a service
 * never runs without checking tokens.
 */
export function secretFromEnv(env: Record<string, string | undefined>, service: string, key = 'SERVICE_AUTH_SECRET'): string {
  const secret = env[key]?.trim()
  if (!secret) throw new Error(`${key} belum di-set; ${service} tidak berjalan tanpa autentikasi token layanan`)
  if (secret.length < MIN_SECRET_LENGTH) throw new Error(`${key} minimal ${MIN_SECRET_LENGTH} karakter`)
  return secret
}

/** Throws when `secret` is too short to sign or check tokens (a configuration error, checked at startup). */
export function assertSecret(secret: string, key = 'SERVICE_AUTH_SECRET') {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) throw new Error(`${key} minimal ${MIN_SECRET_LENGTH} karakter`)
}

const mac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest()
const nowSec = () => Math.floor(Date.now() / 1000)

export function signServiceToken(
  secret: string,
  subject: TokenSubject & { aud: string },
  opts: { ttlSec?: number; now?: number } = {},
): string {
  checkSecret(secret)
  const ttl = opts.ttlSec ?? DEFAULT_TTL_SEC
  if (!(ttl > 0 && ttl <= MAX_TTL_SEC)) throw new Error(`masa berlaku token 1–${MAX_TTL_SEC} detik`)
  const iat = opts.now ?? nowSec()
  const claims: ServiceClaims = { sub: subject.sub, role: subject.role, aud: subject.aud, iat, exp: iat + ttl, jti: randomUUID() }
  if (subject.program !== undefined) claims.program = subject.program
  if (subject.nim !== undefined) claims.nim = subject.nim
  if (subject.perms?.length) claims.perms = [...subject.perms]
  const body = `${HEADER}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`
  return `${body}.${mac(secret, body).toString('base64url')}`
}

export type Verified = { ok: true; claims: ServiceClaims } | { ok: false; reason: string }

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200

/** Signature (timing-safe), header, audience, lifetime and claim shape. Never throws for a bad token. */
export function verifyServiceToken(token: string, opts: { secret: string; audience: string; now?: number }): Verified {
  checkSecret(opts.secret)
  const parts = typeof token === 'string' ? token.split('.') : []
  if (parts.length !== 3) return { ok: false, reason: 'format token tidak valid' }
  const [h, p, s] = parts as [string, string, string]
  const given = Buffer.from(s, 'base64url')
  const expected = mac(opts.secret, `${h}.${p}`)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'tanda tangan token tidak valid' }

  let header: { alg?: unknown }
  let c: Partial<Record<keyof ServiceClaims, unknown>>
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'))
    c = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, reason: 'isi token tidak bisa dibaca' }
  }
  if (header?.alg !== 'HS256') return { ok: false, reason: 'algoritma token tidak diterima' }
  if (!c || typeof c !== 'object') return { ok: false, reason: 'isi token tidak valid' }

  const audience = Buffer.from(String(c.aud ?? ''))
  const wanted = Buffer.from(opts.audience)
  if (audience.length !== wanted.length || !timingSafeEqual(audience, wanted)) return { ok: false, reason: 'token bukan untuk layanan ini' }

  const now = opts.now ?? nowSec()
  if (!Number.isInteger(c.iat) || !Number.isInteger(c.exp)) return { ok: false, reason: 'token tanpa masa berlaku' }
  const iat = c.iat as number
  const exp = c.exp as number
  if (exp <= iat || exp - iat > MAX_TTL_SEC) return { ok: false, reason: 'masa berlaku token terlalu panjang' }
  if (iat > now + CLOCK_SKEW_SEC) return { ok: false, reason: 'token dari masa depan' }
  if (now >= exp + CLOCK_SKEW_SEC) return { ok: false, reason: 'token kedaluwarsa' }

  if (!isStr(c.sub) || !isStr(c.jti)) return { ok: false, reason: 'token tanpa subjek' }
  if (!ROLES.includes(c.role as Role)) return { ok: false, reason: 'peran tidak dikenal' }
  const role = c.role as Role
  if (c.program !== undefined && !isStr(c.program)) return { ok: false, reason: 'prodi tidak valid' }
  if (c.nim !== undefined && !isStr(c.nim)) return { ok: false, reason: 'NIM tidak valid' }
  if ((role === 'admin' || role === 'dosen' || role === 'mahasiswa') && c.program === undefined)
    return { ok: false, reason: 'token kampus tanpa prodi' }
  if (role === 'mahasiswa' && c.nim === undefined) return { ok: false, reason: 'token mahasiswa tanpa NIM' }
  if (c.perms !== undefined) {
    const perms = c.perms
    if (!Array.isArray(perms) || perms.length > PERMISSIONS.length || !perms.every(p => PERMISSIONS.includes(p as Permission)))
      return { ok: false, reason: 'hak tambahan tidak dikenal' }
    if (perms.length && role !== 'pemerintah') return { ok: false, reason: 'hak tambahan hanya untuk pemerintah' }
  }

  const claims: ServiceClaims = { sub: c.sub, role, aud: opts.audience, iat, exp, jti: c.jti }
  if (c.program !== undefined) claims.program = c.program as string
  if (c.nim !== undefined) claims.nim = c.nim as string
  if (Array.isArray(c.perms) && c.perms.length) claims.perms = [...(c.perms as Permission[])]
  return { ok: true, claims }
}

/** The token of an `Authorization: Bearer …` header, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_\-.]+)\s*$/.exec(header ?? '')
  return m ? (m[1] as string) : null
}

/** Claims of the request's bearer token; throws ServiceAuthError(401) otherwise. */
export function authenticate(header: string | null | undefined, opts: { secret: string; audience: string; now?: number }): ServiceClaims {
  const token = bearerToken(header)
  if (!token) throw new ServiceAuthError(401, 'Token layanan wajib (Authorization: Bearer)')
  const v = verifyServiceToken(token, opts)
  if (!v.ok) throw new ServiceAuthError(401, `Token layanan ditolak: ${v.reason}`)
  return v.claims
}

/** Staff of `program` with one of `roles` (default admin and dosen). */
export const isStaffOf = (c: ServiceClaims, program: string, roles: readonly Role[] = ['admin', 'dosen']) =>
  roles.includes(c.role) && c.program === program

/** A government account carrying `perm` (e.g. the governance superadmin). */
export const hasPermission = (c: ServiceClaims, perm: Permission) => c.role === 'pemerintah' && !!c.perms?.includes(perm)

/** The student `nim` of `program` themself. */
export const isStudent = (c: ServiceClaims, program: string, nim: string) =>
  c.role === 'mahasiswa' && c.program === program && c.nim === nim

export const forbidden = (message = 'Tidak berwenang untuk aksi ini') => new ServiceAuthError(403, message)

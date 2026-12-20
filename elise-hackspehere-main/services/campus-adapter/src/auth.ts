// Service-token check for the campus API: who may call which route of this program's instance.

import {
  assertSecret,
  authenticate,
  campusAudience,
  forbidden,
  isStaffOf,
  isStudent,
  ServiceAuthError,
  type ServiceClaims,
} from '@elise/service-auth'
import type { Context, MiddlewareHandler } from 'hono'

/** The secret this instance shares with the portal (SERVICE_AUTH_SECRET, at least 32 characters). Always required. */
export type AuthConfig = { secret: string }

type Env = { Variables: { claims: ServiceClaims } }

/** Verifies the bearer token on every route except GET /health and stores its claims. */
export function serviceAuth(auth: AuthConfig, program: string): MiddlewareHandler<Env> {
  const audience = campusAudience(program)
  assertSecret(auth?.secret)
  return async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/health') return next()
    c.set('claims', authenticate(c.req.header('authorization'), { secret: auth.secret, audience }))
    return next()
  }
}

/** Per-route rules on the verified claims. */
export function guards(program: string) {
  const claims = (c: Context) => {
    const k = c.get('claims') as ServiceClaims | undefined
    if (!k) throw new ServiceAuthError(401, 'Token layanan wajib (Authorization: Bearer)')
    return k
  }
  const deny = (ok: boolean) => {
    if (!ok) throw forbidden()
  }
  return {
    admin(c: Context) {
      deny(isStaffOf(claims(c), program, ['admin']))
    },
    staffOrGovernment(c: Context) {
      const k = claims(c)
      deny(isStaffOf(k, program) || k.role === 'pemerintah')
    },
    /** Staff, government, or a student of this program (public data such as tariffs). */
    anyOfProgram(c: Context) {
      const k = claims(c)
      deny(isStaffOf(k, program) || k.role === 'pemerintah' || (k.role === 'mahasiswa' && k.program === program))
    },
    staff(c: Context) {
      deny(isStaffOf(claims(c), program))
    },
    staffOrStudent(c: Context, nim: string) {
      const k = claims(c)
      deny(isStaffOf(k, program) || isStudent(k, program, nim))
    },
    /** Staff see everything; a student of this program only their own nim (returned); anyone else is refused. */
    listScope(c: Context): { nim: string } | 'all' {
      const k = claims(c)
      if (isStaffOf(k, program)) return 'all'
      if (k.role === 'mahasiswa' && k.program === program && k.nim) return { nim: k.nim }
      throw forbidden()
    },
  }
}

// Session cookie: `base64url(payload).base64url(HMAC-SHA256)`. The payload names the user and the session version
// it was issued under; raising the user's version in the database (logout everywhere, password change, role change)
// revokes every cookie issued before. Pure: no cookies or database here.
import { createHmac, timingSafeEqual } from 'node:crypto'

export type SessionPayload = { uid: number; ver: number; iat: number; exp: number }

export const SESSION_COOKIE = 'elise_session'
export const SESSION_TTL_SEC = 8 * 60 * 60

const mac = (secret: string, data: string) => createHmac('sha256', `elise-session:${secret}`).update(data).digest()

export function signSession(secret: string, uid: number, ver: number, now = Math.floor(Date.now() / 1000), ttl = SESSION_TTL_SEC): string {
  const payload: SessionPayload = { uid, ver, iat: now, exp: now + ttl }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${mac(secret, body).toString('base64url')}`
}

/** The payload of a cookie with a valid signature that has not expired, or null. */
export function readSession(secret: string, value: string | undefined, now = Math.floor(Date.now() / 1000)): SessionPayload | null {
  if (!value) return null
  const [body, sig, extra] = value.split('.')
  if (!body || !sig || extra !== undefined) return null
  const given = Buffer.from(sig, 'base64url')
  const expected = mac(secret, body)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let p: Partial<SessionPayload>
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!Number.isInteger(p.uid) || !Number.isInteger(p.ver) || !Number.isInteger(p.iat) || !Number.isInteger(p.exp)) return null
  if ((p.exp as number) <= now) return null
  return p as SessionPayload
}

/** A cookie is only good while its version equals the user's current one. */
export const sessionMatches = (p: SessionPayload, user: { id: number; session_version: number }) =>
  p.uid === user.id && p.ver === user.session_version

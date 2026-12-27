// Signing in and out, and the current user of a request. Server only.

import type { WalletContext } from '@elise/hashing/contexts'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { config } from './config.ts'
import { DEMO_PERSONAS, openDb, type PortalStore, seedDemoAsync, type UserRow, wrapSqliteDb } from './db.ts'
import { openSupabaseDb } from './db-supabase.ts'
import { getT } from './i18n/server.ts'
import { decoyHash, hashPassword, verifyPassword } from './password.ts'
import { canView, type Persona, type PortalUser } from './permissions.ts'
import { readSession, SESSION_COOKIE, SESSION_TTL_SEC, sessionMatches, signSession } from './session.ts'
import { LIMITS, throttleKeys, throttleState } from './throttle.ts'

let opened: Promise<PortalStore> | undefined
export function portalDb(): Promise<PortalStore> {
  if (!opened) {
    opened = (async () => {
      const c = config()
      const db = c.supabase ? openSupabaseDb(c.supabase) : wrapSqliteDb(openDb(c.dataDir))
      if (c.demo) await seedDemoAsync(db, await hashPassword(c.demoPassword))
      return db
    })()
    // Don't cache a rejected startup promise so transient Supabase errors or late schema setup recover on next request.
    opened.catch(() => {
      opened = undefined
    })
  }
  return opened
}

/** The address a student uses for `context` (see PortalDb.walletOf); null for a non-student or no wallet yet. */
export async function studentWallet(user: PortalUser, context: WalletContext): Promise<string | null> {
  return user.role === 'mahasiswa' && user.program && user.nim ? (await portalDb()).walletOf(user.program, user.nim, context) : null
}

const publicUser = ({ password_hash: _h, session_version: _v, created_at: _c, active: _a, created_by: _b, ...u }: UserRow): PortalUser => u

export async function currentUser(): Promise<PortalUser | null> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value
  const payload = readSession(config().sessionSecret, value)
  if (!payload) return null
  const user = await (await portalDb()).userById(payload.uid)
  return user?.active && sessionMatches(payload, user) ? publicUser(user) : null
}

/** The signed-in user allowed to see `path`; otherwise redirects (login page, or home). Call outside try/catch. */
export async function requireUser(path?: string): Promise<PortalUser> {
  const user = await currentUser()
  if (!user) redirect('/masuk')
  if (path && !canView(user, path)) redirect('/beranda')
  return user
}

async function clientIp() {
  const h = await headers()
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'lokal'
}

export type LoginResult = { ok: true } | { ok: false; error: string }

export async function signIn(login: string, password: string): Promise<LoginResult> {
  const db = await portalDb()
  const now = Math.floor(Date.now() / 1000)
  const keys = throttleKeys(login, await clientIp())
  await db.pruneFailures(now - Math.max(LIMITS.login.windowSec, LIMITS.ip.windowSec))
  const [loginFailures, ipFailures] = await Promise.all([
    db.failures(keys.login, now - LIMITS.login.windowSec),
    db.failures(keys.ip, now - LIMITS.ip.windowSec),
  ])
  const locked = [throttleState(loginFailures, now, LIMITS.login), throttleState(ipFailures, now, LIMITS.ip)].find(s => s.locked)
  if (locked) return { ok: false, error: (await getT())('auth.login.error.locked', { count: Math.ceil(locked.retryAfterSec / 60) }) }

  const user = login.trim() ? await db.userByLogin(login) : undefined
  const ok = await verifyPassword(password, user?.password_hash ?? (await decoyHash()))
  if (!user || !ok) {
    await db.recordFailure([keys.login, keys.ip], now)
    return { ok: false, error: (await getT())('auth.login.error.wrong') }
  }
  await db.clearFailures(keys.login)
  if (!user.active) return { ok: false, error: (await getT())('auth.login.error.inactive') }
  await setSessionCookie(user)
  return { ok: true }
}

/**
 * Sets the password with a one-time link (a new account, or a reset by an admin) and signs the user in. The link is
 * used up; every other session of the account ends.
 */
export async function setPasswordWithLink(token: string, password: string): Promise<LoginResult> {
  const db = await portalDb()
  const user = await db.consumePasswordLink(token, await hashPassword(password))
  if (!user) return { ok: false, error: (await getT())('auth.setPassword.error.expired') }
  await setSessionCookie(user)
  return { ok: true }
}

async function setSessionCookie(user: UserRow) {
  const c = config()
  ;(await cookies()).set(SESSION_COOKIE, signSession(c.sessionSecret, user.id, user.session_version), {
    httpOnly: true,
    sameSite: 'lax',
    secure: c.cookieSecure,
    path: '/',
    maxAge: SESSION_TTL_SEC,
  })
}

export async function signOut() {
  ;(await cookies()).delete(SESSION_COOKIE)
}

/** Revokes every session of the user, including this one. */
export async function signOutEverywhere(user: PortalUser) {
  await (await portalDb()).bumpSessionVersion(user.id)
  await signOut()
}

export async function changePassword(user: PortalUser, current: string, next: string): Promise<LoginResult> {
  const db = await portalDb()
  const row = await db.userById(user.id)
  if (!row || !(await verifyPassword(current, row.password_hash)))
    return { ok: false, error: (await getT())('auth.account.password.error.current') }
  await db.setPassword(user.id, await hashPassword(next))
  const fresh = await db.userById(user.id)
  if (fresh) await setSessionCookie(fresh)
  return { ok: true }
}

/** Demo only (ELISE_DEMO=1): a signed-in user jumps to the demo account of another persona without a password. */
export async function switchToDemoPersona(persona: string): Promise<boolean> {
  if (!config().demo || !(await currentUser())) return false
  if (!Object.hasOwn(DEMO_PERSONAS, persona)) return false
  const target = await (await portalDb()).userByLogin(DEMO_PERSONAS[persona as Persona])
  if (!target?.active) return false
  await setSessionCookie(target)
  return true
}

// Account management rules, pure: who may manage which account, and what a new account must look like. Server actions
// apply them before every write; the database never sees an account that breaks them.
import type { T } from './i18n/messages/index.ts'
import type { PortalUser, Role } from './permissions.ts'

/** Roles a campus admin can give to staff of its own program. */
export const STAFF_ROLES = ['dosen', 'admin'] as const satisfies readonly Role[]
export type StaffRole = (typeof STAFF_ROLES)[number]
/** "Lecturer (read only)" / "Program admin", for the locale of `t`. */
export const staffRoleLabel = (t: T, role: StaffRole) => t(`kampus.staff.role.${role}`)

export const LOGIN_PATTERN = /^[a-z0-9][a-z0-9._-]{2,39}$/

export type NewAccountInput = { login: unknown; name: unknown; role?: unknown }

/** Why a new account can't be made; the words are `kampus.staff.error.<reason>` (staffErrorText). */
export type NewAccountError = 'login' | 'numericLogin' | 'name' | 'role'
export const staffErrorText = (t: T, error: NewAccountError) => t(`kampus.staff.error.${error}`)

/** A checked new account, or the reason it can't be made. Logins are lower-case; names are trimmed. */
export function checkNewAccount(
  input: NewAccountInput,
  roles: readonly StaffRole[] = STAFF_ROLES,
): { ok: true; login: string; name: string; role: StaffRole } | { ok: false; error: NewAccountError } {
  const login = typeof input.login === 'string' ? input.login.trim().toLowerCase() : ''
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : ''
  const role = input.role ?? roles[0]
  if (!LOGIN_PATTERN.test(login)) return { ok: false, error: 'login' }
  if (/^\d+$/.test(login)) return { ok: false, error: 'numericLogin' }
  if (name.length < 2 || name.length > 100) return { ok: false, error: 'name' }
  if (typeof role !== 'string' || !(roles as readonly string[]).includes(role)) return { ok: false, error: 'role' }
  return { ok: true, login, name, role: role as StaffRole }
}

/** A campus admin manages the other staff accounts (admin, dosen) of its own program, never its own account. */
export function mayManage(actor: PortalUser, target: { id: number; role: Role; program: string | null }): boolean {
  return (
    actor.role === 'admin' &&
    !!actor.program &&
    target.program === actor.program &&
    (target.role === 'admin' || target.role === 'dosen') &&
    target.id !== actor.id
  )
}

/** The page a one-time link opens; the token rides in the fragment, so it never reaches a server log or a Referer. */
export const passwordLinkPath = (token: string) => `/atur-sandi#${token}`

'use server'
import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import type { LinkState } from '@/components/one-time-link'
import { portalDb, requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { hashPassword } from '@/lib/password'
import { can } from '@/lib/permissions'
import { checkNewAccount, mayManage, passwordLinkPath, staffErrorText } from '@/lib/staff'

const denied = async (): Promise<LinkState> => ({ ok: false, message: (await getT())('kampus.staff.error.denied') })

/** A password nobody knows: the account can only be entered after its one-time link is used. */
const lockedHash = () => hashPassword(randomBytes(32).toString('base64url'))

async function admin() {
  const user = await requireUser()
  return can(user, 'staff.manage') ? user : null
}

/** A staff account of this program, with a one-time link for its first password. */
export async function addStaff(_prev: LinkState, form: FormData): Promise<LinkState> {
  const user = await admin()
  if (!user?.program) return denied()
  const t = await getT()
  const checked = checkNewAccount({ login: form.get('login'), name: form.get('name'), role: form.get('role') })
  if (!checked.ok) return { ok: false, message: staffErrorText(t, checked.error) }
  const db = await portalDb()
  if (await db.userByLogin(checked.login)) return { ok: false, message: t('kampus.staff.error.taken', { login: checked.login }) }
  const id = await db.createUser({
    login: checked.login,
    name: checked.name,
    role: checked.role,
    program: user.program,
    passwordHash: await lockedHash(),
    createdBy: user.login,
  })
  const token = await db.createPasswordLink(id, 'setup', user.login)
  revalidatePath('/kampus/pengguna')
  return {
    ok: true,
    message: t('kampus.staff.done.created', { login: checked.login, role: t(`kampus.staff.roleInline.${checked.role}`) }),
    link: passwordLinkPath(token),
  }
}

/** Resets the password: the old one stops working at once, every session ends, a one-time link sets a new one. */
export async function resetPassword(_prev: LinkState, form: FormData): Promise<LinkState> {
  const user = await admin()
  if (!user) return denied()
  const db = await portalDb()
  const target = await db.userById(Number(form.get('id')))
  if (!target || !mayManage(user, target)) return denied()
  const t = await getT()
  if (!target.active) return { ok: false, message: t('kampus.staff.error.inactive') }
  await db.setPassword(target.id, await lockedHash())
  const token = await db.createPasswordLink(target.id, 'reset', user.login)
  revalidatePath('/kampus/pengguna')
  return {
    ok: true,
    message: t('kampus.staff.done.reset', { login: target.login }),
    link: passwordLinkPath(token),
  }
}

/** Deactivates (or reactivates) an account: an inactive account cannot sign in and all its sessions end. */
export async function setStaffActive(_prev: LinkState, form: FormData): Promise<LinkState> {
  const user = await admin()
  if (!user) return denied()
  const db = await portalDb()
  const target = await db.userById(Number(form.get('id')))
  if (!target || !mayManage(user, target)) return denied()
  const active = form.get('active') === '1'
  await db.setActive(target.id, active)
  revalidatePath('/kampus/pengguna')
  return {
    ok: true,
    message: (await getT())(active ? 'kampus.staff.done.reactivated' : 'kampus.staff.done.deactivated', { login: target.login }),
  }
}

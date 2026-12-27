'use server'
import { randomBytes } from 'node:crypto'
import { isProgramCode } from '@elise/chain'
import { revalidatePath } from 'next/cache'
import type { LinkState } from '@/components/one-time-link'
import { portalDb, requireUser } from '@/lib/auth'
import { config } from '@/lib/config'
import { governanceView } from '@/lib/governance'
import { getT } from '@/lib/i18n'
import { hashPassword } from '@/lib/password'
import { can } from '@/lib/permissions'
import { checkNewAccount, passwordLinkPath, staffErrorText } from '@/lib/staff'

/**
 * The first admin account of a program, made by the superadmin: the program must be on-chain, have an open
 * registration proposal, or already be served by the portal. The new admin sets a password through a one-time link,
 * then adds the rest of the staff from Pengguna prodi.
 */
export async function createCampusAdmin(_prev: LinkState, form: FormData): Promise<LinkState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'programs.onboard')) return { ok: false, message: t('pemerintah.programs.error.forbidden') }
  const program = String(form.get('program') ?? '').trim()
  if (!isProgramCode(program)) return { ok: false, message: t('pemerintah.programs.error.pickProgram') }
  const view = await governanceView()
  const known =
    config().campuses.some(c => c.program === program) ||
    (view.ok &&
      (view.report.authority.programs.some(p => p.program === program) ||
        view.report.proposals.some(
          p => p.decoded.template === 'registerProgram' && p.decoded.program === program && p.state !== 'CANCELLED',
        )))
  if (!known) return { ok: false, message: t('pemerintah.programs.error.unknownProgram') }
  const checked = checkNewAccount({ login: form.get('login'), name: form.get('name'), role: 'admin' }, ['admin'])
  if (!checked.ok) return { ok: false, message: staffErrorText(await getT(), checked.error) }
  const db = await portalDb()
  if (await db.userByLogin(checked.login))
    return { ok: false, message: t('pemerintah.programs.error.loginTaken', { login: checked.login }) }
  const id = await db.createUser({
    login: checked.login,
    name: checked.name,
    role: 'admin',
    program,
    passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
    createdBy: user.login,
  })
  const token = await db.createPasswordLink(id, 'setup', user.login)
  revalidatePath('/pemerintah/prodi')
  return {
    ok: true,
    message: t('pemerintah.programs.done.created', { login: checked.login, program }),
    link: passwordLinkPath(token),
  }
}

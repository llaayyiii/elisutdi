'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { verifyApi } from '@/lib/verify-api'

export type IssueState = { ok: boolean; message: string; key?: string } | null

/** A new key for an employer; the key itself is returned to this form once and never stored in the portal. */
export async function issueKeyAction(_prev: IssueState, form: FormData): Promise<IssueState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'verifyapi.manage')) return { ok: false, message: t('pemerintah.api.error.forbidden') }
  const res = await verifyApi(user).issue(String(form.get('label') ?? ''))
  revalidatePath('/pemerintah/api')
  if (!res.ok) return { ok: false, message: res.error }
  return {
    ok: true,
    message: t('pemerintah.api.issued', { label: res.data.label }),
    key: res.data.key,
  }
}

export async function revokeKeyAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'verifyapi.manage')) return failed(t('pemerintah.api.error.forbidden'))
  const res = await verifyApi(user).revoke(String(form.get('id') ?? ''))
  revalidatePath('/pemerintah/api')
  if (!res.ok) return failed(res.error)
  return done(t('pemerintah.api.revokedDone', { label: res.data.label }))
}

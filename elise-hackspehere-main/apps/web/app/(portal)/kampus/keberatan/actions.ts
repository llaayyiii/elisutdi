'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { getI18n, type T } from '@/lib/i18n'
import { OBJECTION_TEXT_MAX, OBJECTION_TEXT_MIN, objectionApi } from '@/lib/objections'
import { can } from '@/lib/permissions'

function input(form: FormData, t: T) {
  const id = Number(form.get('id'))
  const text = String(form.get('text') ?? '').trim()
  if (!Number.isInteger(id) || id < 0) return t('kampus.objections.error.invalid')
  if (text.length < OBJECTION_TEXT_MIN) return t('kampus.objections.error.short', { min: OBJECTION_TEXT_MIN })
  if (text.length > OBJECTION_TEXT_MAX) return t('kampus.objections.error.long', { max: OBJECTION_TEXT_MAX })
  return { id, text }
}

async function admin() {
  const user = await requireUser()
  return can(user, 'objection.respond') ? user : null
}

/** The campus answers a filed objection; the text stays with the campus, its hash goes on-chain with the campus key. */
export async function respondObjection(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await admin()
  const { t } = await getI18n()
  if (!user) return failed(t('kampus.objections.error.denied'))
  const v = input(form, t)
  if (typeof v === 'string') return failed(v)
  const res = await objectionApi(user).respond(v.id, v.text)
  revalidatePath('/kampus/keberatan')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.objections.responded', { id: v.id }))
}

/** The campus closes an objection as accepted or rejected, with an explanation. */
export async function resolveObjection(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await admin()
  const { t, f } = await getI18n()
  if (!user) return failed(t('kampus.objections.error.denied'))
  const v = input(form, t)
  if (typeof v === 'string') return failed(v)
  const outcome = String(form.get('outcome') ?? '')
  if (outcome !== 'DITERIMA' && outcome !== 'DITOLAK') return failed(t('kampus.objections.error.outcome'))
  const res = await objectionApi(user).resolve(v.id, outcome, v.text)
  revalidatePath('/kampus/keberatan')
  if (!res.ok) return failed(res.error)
  return outcome === 'DITERIMA'
    ? done(t('kampus.objections.resolvedAccepted', { id: v.id, semester: f.semester(res.data.semester) }))
    : done(t('kampus.objections.resolvedRejected', { id: v.id }))
}

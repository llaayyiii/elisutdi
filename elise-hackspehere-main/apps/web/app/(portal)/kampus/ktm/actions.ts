'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { photosApi } from '@/lib/photos'

const idOf = (form: FormData) => {
  const n = Number(form.get('id'))
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Approves a student's pas foto: the next KTM issued or renewed for that student carries its SHA-256. */
export async function approvePhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'photo.review')) return failed(t('kampus.cards.photos.error.approveDenied'))
  const id = idOf(form)
  if (!id) return failed(t('kampus.cards.photos.error.invalid'))
  const res = await photosApi(user).approve(id)
  revalidatePath('/kampus/ktm')
  revalidatePath('/mahasiswa/ktm')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.cards.photos.approved', { nim: res.data.nim }))
}

export async function rejectPhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'photo.review')) return failed(t('kampus.cards.photos.error.rejectDenied'))
  const id = idOf(form)
  const reason = String(form.get('reason') ?? '')
    .trim()
    .slice(0, 500)
  if (!id) return failed(t('kampus.cards.photos.error.invalid'))
  if (!reason) return failed(t('kampus.cards.photos.error.reasonRequired'))
  const res = await photosApi(user).reject(id, reason)
  revalidatePath('/kampus/ktm')
  revalidatePath('/mahasiswa/ktm')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.cards.photos.rejected', { nim: res.data.nim }))
}

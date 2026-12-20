'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { MAX_PHOTO_BYTES, photosApi } from '@/lib/photos'

/** The cropped pas foto goes to the campus for approval; the campus checks the type, size and frame again. */
export async function uploadPhoto(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'student.self')) return failed(t('mahasiswa.photo.error.studentOnly'))
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) return failed(t('mahasiswa.photo.error.choose'))
  if (file.size > MAX_PHOTO_BYTES) return failed(t('mahasiswa.photo.error.size'))
  const res = await photosApi(user).upload(file)
  revalidatePath('/mahasiswa/ktm')
  if (!res.ok) return failed(res.error)
  return done(t('mahasiswa.photo.done'))
}

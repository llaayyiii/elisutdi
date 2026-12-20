'use server'
import { revalidatePath } from 'next/cache'
import { FLAG_NOTE_MAX, FLAG_REASONS, type FlagReason } from '@/lib/access-log'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { ownCredentialsOf, verifyApi } from '@/lib/verify-api'

/**
 * Flags a check of one of the student's own credentials. The credential ids come from the campus for this session's
 * student, never from the form, so a student can only flag checks of their own diploma or KTM.
 */
export async function flagCheck(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'student.self')) return failed(t('mahasiswa.access.flag.error.entry'))
  const id = Number(form.get('entry'))
  const reason = String(form.get('reason') ?? '') as FlagReason
  const note = String(form.get('note') ?? '').trim()
  if (!FLAG_REASONS.includes(reason)) return failed(t('mahasiswa.access.flag.error.reason'))
  if ([...note].length > FLAG_NOTE_MAX) return failed(t('mahasiswa.access.flag.error.note'))
  if (!Number.isSafeInteger(id) || id <= 0) return failed(t('mahasiswa.access.flag.error.entry'))
  const own = await ownCredentialsOf(user)
  if (!own.ok) return failed(own.error)
  const res = await verifyApi(user).flag(id, own.data, reason, note)
  revalidatePath('/mahasiswa/akses')
  if (!res.ok) return failed(res.status === 404 ? t('mahasiswa.access.flag.error.entry') : res.error)
  return done(t('mahasiswa.access.flag.done'))
}

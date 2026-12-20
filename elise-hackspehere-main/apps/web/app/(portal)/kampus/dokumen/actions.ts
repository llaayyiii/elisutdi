'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { ARCHIVE_KINDS, documentsApi, fileProblem } from '@/lib/documents'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { kindLabel } from './kinds'

const SHA = /^0x[0-9a-fA-F]{64}$/

/** An archive document (ijazah lama, KHS/transkrip, lainnya): encrypted at the campus, its SHA-256 recorded on-chain. */
export async function uploadDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'documents.manage')) return failed(t('kampus.documents.error.denied'))
  const kind = Number(form.get('kind'))
  if (!(ARCHIVE_KINDS as readonly number[]).includes(kind)) return failed(t('kampus.documents.error.kind'))
  const file = form.get('file')
  const problem = fileProblem(file, t)
  if (problem) return failed(problem)
  const note = String(form.get('note') ?? '')
    .trim()
    .slice(0, 500)
  const res = await documentsApi(user).upload(file as File, { kind, note })
  revalidatePath('/kampus/dokumen')
  if (!res.ok) return failed(res.error)
  const d = res.data
  return done(
    d.created
      ? t('kampus.documents.recorded', { name: d.name, kind: kindLabel(t, d.kind) })
      : t('kampus.documents.duplicate', { name: d.name, kind: kindLabel(t, d.kind) }),
  )
}

/** Marks a document revoked on-chain with the hash of the reason; the record stays. */
export async function revokeDocument(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'documents.manage')) return failed(t('kampus.documents.error.denied'))
  const sha = String(form.get('sha') ?? '')
  const reason = String(form.get('reason') ?? '')
    .trim()
    .slice(0, 1000)
  if (!SHA.test(sha)) return failed(t('kampus.documents.error.invalid'))
  if (!reason) return failed(t('kampus.documents.error.reasonRequired'))
  const res = await documentsApi(user).revoke(sha, reason)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.documents.revoked'))
}

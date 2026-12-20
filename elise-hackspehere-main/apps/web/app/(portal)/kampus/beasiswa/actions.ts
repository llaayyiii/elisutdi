'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { enrolmentProof, scholarshipApi } from '@/lib/scholarships'
import { fundService } from '@/lib/services'

async function campusAdmin(form: FormData) {
  const user = await requireUser()
  const funder = fundService(String(form.get('funder') ?? ''))
  const id = Number(form.get('id'))
  const t = await getT()
  // the program's admin, as for every other campus write (lib/permissions: campus admin)
  if (!can(user, 'campus.report')) return { ok: false as const, error: failed(t('kampus.scholarships.error.denied')) }
  if (!funder || !Number.isInteger(id) || id <= 0) return { ok: false as const, error: failed(t('kampus.scholarships.error.unknown')) }
  return { ok: true as const, user, funder, id, t }
}

/**
 * Enrolment check: this campus proves from its own records that the student is active and in the newest Terverifikasi
 * report (campus-adapter /enrolment), and the funder's service checks that proof on the chain before accepting it.
 */
export async function verifyApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  const c = await campusAdmin(form)
  if (!c.ok) return c.error
  const nim = String(form.get('nim') ?? '').trim()
  const proof = await enrolmentProof(c.user, nim)
  if (!proof.ok) return failed(c.t('kampus.scholarships.error.notYet', { detail: proof.error }))
  const res = await scholarshipApi(c.user, c.funder).verify(c.id, proof.data)
  revalidatePath('/kampus/beasiswa')
  if (!res.ok) return failed(res.error)
  return done(c.t('kampus.scholarships.done.verified', { nim, semester: String(proof.data.semester), funder: c.funder.name }))
}

export async function rejectApplicationByCampus(_prev: ActionState, form: FormData): Promise<ActionState> {
  const c = await campusAdmin(form)
  if (!c.ok) return c.error
  const reason = String(form.get('reason') ?? '').trim()
  if (reason.length < 5) return failed(c.t('kampus.scholarships.error.reason'))
  const res = await scholarshipApi(c.user, c.funder).campusReject(c.id, reason.slice(0, 500))
  revalidatePath('/kampus/beasiswa')
  if (!res.ok) return failed(res.error)
  return done(c.t('kampus.scholarships.done.rejected'))
}

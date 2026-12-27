'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { portalDb, requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { canManageFund } from '@/lib/permissions'
import { scholarshipApi } from '@/lib/scholarships'
import { fundService } from '@/lib/services'

/** The funder named in the form, if this officer runs it. */
async function officer(form: FormData) {
  const user = await requireUser()
  const t = await getT()
  const funder = fundService(String(form.get('funder') ?? ''))
  if (!funder) return { ok: false as const, error: failed(t('pemerintah.funds.error.unknownFunder')) }
  if (!canManageFund(user, funder))
    return { ok: false as const, error: failed(t('pemerintah.funds.apps.error.notOfficer', { funder: funder.name })) }
  return { ok: true as const, user, funder, t }
}

const WIB_END_OF_DAY = (date: string) => Math.floor(new Date(`${date}T23:59:59+07:00`).getTime() / 1000)

export async function openApplicationWindow(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await officer(form)
  if (!o.ok) return o.error
  const fundId = String(form.get('fundId') ?? '')
  const semester = Number(form.get('semester'))
  const title = String(form.get('title') ?? '').trim()
  const criteria = String(form.get('criteria') ?? '').trim()
  const allowance = Number(String(form.get('allowance') ?? '').replace(/[^\d]/g, ''))
  const golongan = Number(form.get('golongan') || 1)
  const closes = String(form.get('closesOn') ?? '').trim()
  const t = o.t
  if (!/^0x[0-9a-fA-F]{64}$/.test(fundId)) return failed(t('pemerintah.funds.error.pickFund'))
  if (!Number.isInteger(semester) || semester <= 0) return failed(t('pemerintah.funds.error.pickSemester'))
  if (title.length < 3 || criteria.length < 10) return failed(t('pemerintah.funds.apps.error.fields'))
  if (!Number.isInteger(allowance) || allowance < 0) return failed(t('pemerintah.funds.error.allowance'))
  if (closes && !/^\d{4}-\d{2}-\d{2}$/.test(closes)) return failed(t('pemerintah.funds.apps.error.closeDate'))
  const res = await scholarshipApi(o.user, o.funder).openWindow({
    fundId,
    semester,
    title: title.slice(0, 120),
    criteria: criteria.slice(0, 2000),
    allowance,
    golongan,
    closesAt: closes ? WIB_END_OF_DAY(closes) : null,
  })
  revalidatePath('/pemerintah/beasiswa')
  if (!res.ok) return failed(res.error)
  return done(t('pemerintah.funds.apps.opened', { title: res.data.title }))
}

export async function closeApplicationWindow(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await officer(form)
  if (!o.ok) return o.error
  const res = await scholarshipApi(o.user, o.funder).closeWindow(Number(form.get('window')))
  revalidatePath('/pemerintah/beasiswa')
  if (!res.ok) return failed(res.error)
  return done(o.t('pemerintah.funds.apps.windowClosed'))
}

/** Approve a campus-verified application: the funder's service checks again and authorizes on EducationFund. */
export async function approveApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await officer(form)
  if (!o.ok) return o.error
  const nim = String(form.get('nim') ?? '').trim()
  // the recipient is the scholarship address registered on the student's account, never typed in
  const wallet = await (await portalDb()).walletByNim(nim, 'fund')
  const res = await scholarshipApi(o.user, o.funder).approve(Number(form.get('id')), wallet)
  revalidatePath('/pemerintah', 'layout')
  if (!res.ok) return failed(res.error)
  return done(o.t('pemerintah.funds.apps.approved', { nim }))
}

export async function rejectApplication(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await officer(form)
  if (!o.ok) return o.error
  const reason = String(form.get('reason') ?? '').trim()
  if (reason.length < 5) return failed(o.t('pemerintah.funds.apps.error.reason'))
  const res = await scholarshipApi(o.user, o.funder).reject(Number(form.get('id')), reason.slice(0, 500))
  revalidatePath('/pemerintah/beasiswa')
  if (!res.ok) return failed(res.error)
  return done(o.t('pemerintah.funds.apps.rejected'))
}

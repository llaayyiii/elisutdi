'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { portalDb, requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getT } from '@/lib/i18n'
import { can, canManageFund } from '@/lib/permissions'
import { attesterApi, fundApi, fundService, gatewayApi } from '@/lib/services'

const RESULTS = ['attested', 'revealed', 'done', 'waiting', 'skipped', 'error'] as const
const isResult = (a: string): a is (typeof RESULTS)[number] => (RESULTS as readonly string[]).includes(a)

export async function processQueue(_prev: ActionState, _form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'queue.process')) return failed(t('pemerintah.queue.process.forbidden'))
  const res = await attesterApi(user).process()
  revalidatePath('/pemerintah', 'layout')
  revalidatePath('/beranda')
  if (!res.ok) return failed(res.error)
  if (res.data.length === 0) return done(t('pemerintah.queue.process.empty'))
  const lines = res.data
    .map(x => {
      const vars = {
        program: programName(x.program),
        semester: String(x.semester),
        result: isResult(x.action) ? t(`pemerintah.queue.result.${x.action}`) : x.action,
      }
      return x.note && x.action !== 'done'
        ? t('pemerintah.queue.process.lineNote', { ...vars, note: x.note })
        : t('pemerintah.queue.process.line', vars)
    })
    .join('; ')
  const errors = res.data.filter(x => x.action === 'error').length
  return errors
    ? failed(t('pemerintah.queue.process.doneWithErrors', { count: errors, lines }))
    : done(t('pemerintah.queue.process.done', { lines }))
}

// ---- scholarships and aid (one funder service per funder) ----

/** The funder service named in the form, if this officer runs it. */
async function fundOfficer(form: FormData) {
  const user = await requireUser()
  const t = await getT()
  const funder = fundService(String(form.get('funder') ?? ''))
  if (!funder) return { user, t, funder: null, error: failed(t('pemerintah.funds.error.unknownFunder')) }
  if (!canManageFund(user, funder))
    return { user, t, funder: null, error: failed(t('pemerintah.funds.error.notOfficer', { funder: funder.name })) }
  return { user, t, funder, error: null }
}

const NIM = /^[0-9A-Za-z]{4,20}$/

export async function createFund(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await fundOfficer(form)
  if (!o.funder) return o.error
  const code = String(form.get('code') ?? '')
    .trim()
    .toUpperCase()
  const name = String(form.get('name') ?? '').trim()
  if (!/^[A-Z0-9-]{3,60}$/.test(code) || !name) return failed(o.t('pemerintah.funds.error.fundFields'))
  const res = await fundApi(o.user, o.funder).createFund(code, name.slice(0, 120))
  revalidatePath('/pemerintah', 'layout')
  if (!res.ok) return failed(res.error)
  return done(o.t('pemerintah.funds.fundCreated', { name: res.data.name, funder: o.funder.name }))
}

/** Checks every listed student now (agreed report via Neo Feeder + chain); wallets come from the students' accounts. */
export async function createBatch(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await fundOfficer(form)
  if (!o.funder) return o.error
  const fundId = String(form.get('fundId') ?? '')
  const semester = Number(form.get('semester'))
  const golongan = Number(form.get('golongan') || 1)
  const allowance = Number(String(form.get('allowance') ?? '').replace(/[^\d]/g, ''))
  const nims = [
    ...new Set(
      String(form.get('nims') ?? '')
        .split(/[\s,;]+/)
        .map(n => n.trim())
        .filter(Boolean),
    ),
  ]
  if (!/^0x[0-9a-fA-F]{64}$/.test(fundId)) return failed(o.t('pemerintah.funds.error.pickFund'))
  if (!Number.isInteger(semester) || semester <= 0) return failed(o.t('pemerintah.funds.error.pickSemester'))
  if (!nims.length || nims.length > 200 || !nims.every(n => NIM.test(n))) return failed(o.t('pemerintah.funds.error.nims'))
  if (!Number.isInteger(allowance) || allowance < 0) return failed(o.t('pemerintah.funds.error.allowance'))
  const db = await portalDb()
  const students = await Promise.all(nims.map(async nim => ({ nim, wallet: await db.walletByNim(nim, 'fund'), golongan, allowance })))
  const res = await fundApi(o.user, o.funder).createBatch(fundId, semester, students)
  revalidatePath('/pemerintah', 'layout')
  if (!res.ok) return failed(res.error)
  const ok = res.data.items.filter(i => i.result === 'LULUS').length
  return done(o.t('pemerintah.funds.batchCreated', { id: res.data.id, passed: ok, held: res.data.items.length - ok }))
}

export async function authorizeBatch(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await fundOfficer(form)
  if (!o.funder) return o.error
  const res = await fundApi(o.user, o.funder).authorize(Number(form.get('batch')))
  revalidatePath('/pemerintah', 'layout')
  if (!res.ok) return failed(res.error)
  const n = res.data.items.filter(i => i.onChain === 'AUTHORIZED').length
  return done(o.t('pemerintah.funds.authorized', { count: n }))
}

/** Re-checks and pays; then asks the bank gateway to record the payout now, so the states move on at once. */
export async function disburseBatch(_prev: ActionState, form: FormData): Promise<ActionState> {
  const o = await fundOfficer(form)
  if (!o.funder) return o.error
  const res = await fundApi(o.user, o.funder).disburse(Number(form.get('batch')))
  if (res.ok) await gatewayApi(o.user).sync()
  revalidatePath('/pemerintah', 'layout')
  revalidatePath('/beranda')
  if (!res.ok) return failed(res.error)
  const paid = res.data.items.filter(i => i.state === 'paid').length
  const cancelled = res.data.items.filter(i => i.state === 'cancelled').length
  return done(
    cancelled ? o.t('pemerintah.funds.disbursedCancelled', { paid, cancelled }) : o.t('pemerintah.funds.disbursed', { count: paid }),
  )
}

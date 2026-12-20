'use server'
import { revalidatePath } from 'next/cache'
import { isAddressEqual } from 'viem'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser, studentWallet } from '@/lib/auth'
import { objectionTarget } from '@/lib/chain'
import { getI18n, type T } from '@/lib/i18n'
import { type DraftResult, type FilingInput, OBJECTION_TEXT_MAX, OBJECTION_TEXT_MIN, objectionApi } from '@/lib/objections'
import { can } from '@/lib/permissions'

const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/

async function student() {
  const user = await requireUser()
  return can(user, 'student.self') ? user : null
}

function filing(t: T, input: FilingInput): FilingInput | string {
  const semester = Number(input?.semester)
  const course = typeof input?.course === 'string' ? input.course.trim() : ''
  const text = typeof input?.text === 'string' ? input.text.trim() : ''
  if (!Number.isInteger(semester) || semester <= 0 || !course) return t('mahasiswa.objection.error.choose')
  if (text.length < OBJECTION_TEXT_MIN) return t('mahasiswa.objection.error.min', { min: OBJECTION_TEXT_MIN })
  if (text.length > OBJECTION_TEXT_MAX) return t('mahasiswa.objection.error.max', { max: OBJECTION_TEXT_MAX })
  return { semester, course, text }
}

/**
 * Asks the campus for the FileObjection message of one grade, for the objection address registered on this account (its
 * own address, unlinkable to the student's diploma or scholarships on-chain). The domain must
 * be the ObjectionRegistry of the portal's own deployment, so the browser never signs for another contract.
 */
export async function draftObjection(input: FilingInput): Promise<DraftResult> {
  const user = await student()
  const { t } = await getI18n()
  if (!user) return { ok: false, message: t('mahasiswa.objection.error.studentOnly') }
  const wallet = await studentWallet(user, 'objection')
  if (!wallet) return { ok: false, message: t('mahasiswa.objection.error.noWallet') }
  const f = filing(t, input)
  if (typeof f === 'string') return { ok: false, message: f }
  const target = objectionTarget()
  if (!target) return { ok: false, message: t('mahasiswa.objection.error.noChain') }
  const res = await objectionApi(user).draft(f, wallet)
  if (!res.ok) return { ok: false, message: res.error }
  const d = res.data
  if (
    d.domain.chainId !== target.chainId ||
    !isAddressEqual(d.domain.verifyingContract, target.registry) ||
    !isAddressEqual(d.message.student, wallet as `0x${string}`)
  )
    return { ok: false, message: t('mahasiswa.objection.error.mismatch') }
  return { ok: true, draft: d }
}

/** Relays the FileObjection the student's wallet signed in the browser; the campus-adapter sends it on-chain. */
export async function fileObjection(
  input: FilingInput & { statementSalt: string; nonce: string; signature: string },
): Promise<ActionState> {
  const user = await student()
  const { t, f: fmt } = await getI18n()
  if (!user) return failed(t('mahasiswa.objection.error.studentOnly'))
  const f = filing(t, input)
  if (typeof f === 'string') return failed(f)
  const { statementSalt, nonce, signature } = input
  if (!HEX32.test(String(statementSalt)) || !/^\d{1,30}$/.test(String(nonce)) || !SIGNATURE.test(String(signature)))
    return failed(t('mahasiswa.objection.error.signature'))
  const wallet = await studentWallet(user, 'objection')
  if (!wallet) return failed(t('mahasiswa.objection.error.noWallet'))
  const res = await objectionApi(user).file({ ...f, statementSalt, nonce, signature }, wallet)
  revalidatePath('/mahasiswa', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('mahasiswa.objection.done', { id: String(res.data.id), course: f.course, semester: fmt.semester(f.semester) }))
}

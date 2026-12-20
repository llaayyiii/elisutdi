'use server'
import { isNik } from '@elise/hashing'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser, studentWallet } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { identityApi } from '@/lib/identity'
import { can } from '@/lib/permissions'

const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

async function student() {
  const user = await requireUser()
  return can(user, 'student.self') ? user : null
}
const denied = async () => failed((await getT())('mahasiswa.denied'))

/**
 * Hands the binding the student's DID key signed in the browser to the identity relayer, for the DID address registered
 * on the account (its own address, never one from the form) and the account's name. The NIK passes through and is not kept here.
 */
export async function bindNik(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await student()
  if (!user) return denied()
  const t = await getT()
  const identity = await studentWallet(user, 'did')
  if (!identity) return failed(t('mahasiswa.identity.error.noWallet'))
  const nik = str(form, 'nik').replace(/[\s.]/g, '')
  const birthDate = str(form, 'birthDate')
  const salt = str(form, 'salt')
  const signature = str(form, 'signature')
  if (!isNik(nik)) return failed(t('mahasiswa.identity.error.nik'))
  if (!DATE.test(birthDate)) return failed(t('mahasiswa.identity.error.birthDate'))
  if (!HEX32.test(salt) || !SIGNATURE.test(signature)) return failed(t('mahasiswa.identity.error.signature'))
  const res = await identityApi(user).bind({ identity, nik, name: user.name, birthDate, salt, signature })
  revalidatePath('/mahasiswa/identitas')
  if (!res.ok) return failed(res.error)
  return done(t('mahasiswa.identity.done.bound'))
}

/** Relays the revocation the student's wallet signed over the binding's commitment. */
export async function revokeNik(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await student()
  if (!user) return denied()
  const t = await getT()
  const identity = await studentWallet(user, 'did')
  if (!identity) return failed(t('mahasiswa.identity.error.noWalletRevoke'))
  const signature = str(form, 'signature')
  if (!SIGNATURE.test(signature)) return failed(t('mahasiswa.identity.error.signature'))
  const res = await identityApi(user).revoke({ identity, signature })
  revalidatePath('/mahasiswa/identitas')
  if (!res.ok) return failed(res.error)
  return done(t('mahasiswa.identity.done.revoked'))
}

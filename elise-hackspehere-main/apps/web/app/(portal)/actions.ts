'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { type ActionState, done, failed } from '@/lib/action-state'
import { changePassword, requireUser, signOut, signOutEverywhere, switchToDemoPersona } from '@/lib/auth'
import { getT, translatorFor } from '@/lib/i18n'
import { MIN_PASSWORD_LENGTH } from '@/lib/password'
import { parsePrefs, writePrefs } from '@/lib/prefs'

export async function logout() {
  await signOut()
  redirect('/masuk')
}

export async function logoutEverywhere() {
  const user = await requireUser()
  await signOutEverywhere(user)
  redirect('/masuk')
}

export async function updatePassword(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  const current = String(form.get('current') ?? '')
  const next = String(form.get('next') ?? '')
  if (next.length < MIN_PASSWORD_LENGTH) return failed(t('auth.account.password.error.short', { min: MIN_PASSWORD_LENGTH }))
  if (next !== String(form.get('confirm') ?? '')) return failed(t('auth.account.password.error.mismatch'))
  const res = await changePassword(user, current, next)
  return res.ok ? done(t('auth.account.password.done')) : failed(res.error)
}

export async function switchPersona(form: FormData) {
  await requireUser()
  await switchToDemoPersona(String(form.get('persona') ?? ''))
  redirect('/beranda')
}

export async function savePrefs(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser()
  const prefs = parsePrefs({ text: form.get('text'), lang: form.get('lang'), density: form.get('density'), motion: form.get('motion') })
  await writePrefs(prefs)
  revalidatePath('/', 'layout')
  return done(translatorFor(prefs.lang)('shell.settings.saved'))
}

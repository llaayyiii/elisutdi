'use server'
import { redirect } from 'next/navigation'
import { type ActionState, failed } from '@/lib/action-state'
import { portalDb, setPasswordWithLink } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { MIN_PASSWORD_LENGTH } from '@/lib/password'

const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Who a link is for (name and login only), so the page can say whose password is being set. Null when it doesn't work. */
export async function linkInfo(token: string): Promise<{ name: string; login: string; purpose: 'setup' | 'reset' } | null> {
  if (!TOKEN.test(token)) return null
  const l = await (await portalDb()).passwordLink(token)
  return l ? { name: l.user.name, login: l.user.login, purpose: l.purpose } : null
}

export async function setPassword(_prev: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get('token') ?? '')
  const password = String(form.get('password') ?? '').slice(0, 200)
  const again = String(form.get('again') ?? '').slice(0, 200)
  const t = await getT()
  if (!TOKEN.test(token)) return failed(t('auth.setPassword.error.incomplete'))
  if (password.length < MIN_PASSWORD_LENGTH) return failed(t('auth.setPassword.error.short', { min: MIN_PASSWORD_LENGTH }))
  if (password !== again) return failed(t('auth.setPassword.error.mismatch'))
  const res = await setPasswordWithLink(token, password)
  if (!res.ok) return failed(res.error)
  redirect('/beranda')
}

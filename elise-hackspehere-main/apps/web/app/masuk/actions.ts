'use server'
import { redirect } from 'next/navigation'
import { type ActionState, failed } from '@/lib/action-state'
import { signIn } from '@/lib/auth'
import { getT } from '@/lib/i18n'

export async function login(_prev: ActionState, form: FormData): Promise<ActionState> {
  const name = String(form.get('login') ?? '').slice(0, 100)
  const password = String(form.get('password') ?? '').slice(0, 200)
  if (!name || !password) return failed((await getT())('auth.login.error.missing'))
  const res = await signIn(name, password)
  if (!res.ok) return failed(res.error)
  redirect('/beranda')
}

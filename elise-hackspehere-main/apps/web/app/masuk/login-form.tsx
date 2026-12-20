'use client'
import { useActionState, useRef } from 'react'
import { FormMessage } from '@/components/action-form'
import { SubmitButton } from '@/components/submit-button'
import { Field, Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import { login } from './actions'

export type DemoAccount = { login: string; name: string; persona: string }

export function LoginForm({ demo }: { demo: { password: string; accounts: DemoAccount[] } | null }) {
  const t = useT()
  const [state, action] = useActionState(login, null)
  const loginRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const fill = (a: DemoAccount) => {
    if (loginRef.current) loginRef.current.value = a.login
    if (passwordRef.current && demo) passwordRef.current.value = demo.password
  }
  return (
    <div className="grid gap-6">
      <form action={action} className="grid gap-4" data-form="masuk">
        <Field label={t('auth.login.username')} htmlFor="login">
          <Input ref={loginRef} id="login" name="login" autoComplete="username" required autoFocus />
        </Field>
        <Field label={t('auth.login.password')} htmlFor="password">
          <Input ref={passwordRef} id="password" name="password" type="password" autoComplete="current-password" required />
        </Field>
        <SubmitButton pendingLabel={t('auth.login.pending')} size="lg" className="w-full">
          {t('auth.login.submit')}
        </SubmitButton>
        <FormMessage state={state} />
      </form>
      {demo && (
        <div className="grid gap-3 rounded-xl border bg-card p-4">
          <p className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">{t('auth.login.demoTitle')}</p>
          <p className="text-xs text-muted-foreground">
            {rich(t('auth.login.demoHint', { password: demo.password }), {
              code: c => <code className="rounded bg-muted px-1 font-mono">{c}</code>,
            })}
          </p>
          <div className="grid gap-1 sm:grid-cols-2">
            {demo.accounts.map(a => (
              <button
                key={a.login}
                type="button"
                onClick={() => fill(a)}
                className="rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="block font-medium">{a.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {a.persona} · {a.login}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

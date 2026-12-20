'use client'
import { useEffect, useState } from 'react'
import { ActionForm } from '@/components/action-form'
import { Field, Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/client'
import { linkInfo, setPassword } from './actions'

type Info = { name: string; login: string; purpose: 'setup' | 'reset' }

/** The token is read from the URL fragment (never sent with the page request), checked, then sent with the new password. */
export function SetPasswordForm({ minLength }: { minLength: number }) {
  const t = useT()
  const [token, setToken] = useState<string | null>(null)
  const [info, setInfo] = useState<Info | null | 'loading'>('loading')
  useEffect(() => {
    const hash = window.location.hash.slice(1)
    setToken(hash)
    linkInfo(hash).then(setInfo, () => setInfo(null))
  }, [])
  if (info === 'loading') return <p className="text-sm text-muted-foreground">{t('auth.setPassword.checking')}</p>
  if (!info || !token)
    return (
      <p role="alert" data-link="invalid" className="rounded-lg bg-bad px-3.5 py-2.5 text-sm text-bad-foreground">
        {t('auth.setPassword.invalid')}
      </p>
    )
  return (
    <div className="grid gap-6" data-link="valid">
      <p className="text-sm text-muted-foreground">
        {t(info.purpose === 'setup' ? 'auth.setPassword.forSetup' : 'auth.setPassword.forReset', { name: info.name, login: info.login })}
      </p>
      <ActionForm action={setPassword} submitLabel={t('auth.setPassword.save')} pendingLabel={t('common.action.saving')} name="atur-sandi">
        <input type="hidden" name="token" value={token} />
        <Field label={t('auth.setPassword.new')} htmlFor="password" hint={t('auth.setPassword.hint', { min: minLength })}>
          <Input id="password" name="password" type="password" required minLength={minLength} autoComplete="new-password" />
        </Field>
        <Field label={t('auth.setPassword.again')} htmlFor="again">
          <Input id="again" name="again" type="password" required minLength={minLength} autoComplete="new-password" />
        </Field>
      </ActionForm>
    </div>
  )
}

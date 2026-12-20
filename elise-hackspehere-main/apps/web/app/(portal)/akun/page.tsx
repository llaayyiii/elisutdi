import type { Metadata } from 'next'
import { ActionForm } from '@/components/action-form'
import { Card, PageHeader } from '@/components/elise'
import { SubmitButton } from '@/components/submit-button'
import { Field, Input } from '@/components/ui/input'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getT } from '@/lib/i18n'
import { MIN_PASSWORD_LENGTH } from '@/lib/password'
import { AGENCY_LABEL } from '@/lib/permissions'
import { initials } from '@/lib/utils'
import { logoutEverywhere, updatePassword } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('auth.account.metaTitle') }
}

export default async function AccountPage() {
  const user = await requireUser('/akun')
  const t = await getT()
  const rows: [string, string, boolean?][] = [
    [t('auth.account.role'), t(`shell.role.${user.role}`)],
    ...(user.agency ? ([[t('auth.account.agency'), AGENCY_LABEL[user.agency]]] as [string, string][]) : []),
    ...(user.program ? ([[t('auth.account.program'), programName(user.program)]] as [string, string][]) : []),
    ...(user.nim ? ([[t('auth.account.nim'), user.nim, true]] as [string, string, boolean][]) : []),
    ...(user.wallet ? ([[t('auth.account.wallet'), user.wallet, true]] as [string, string, boolean][]) : []),
  ]
  return (
    <>
      <PageHeader label={t(`shell.role.${user.role}`)} title={t('auth.account.title')}>
        {t('auth.account.lead')}
      </PageHeader>
      <div className="grid max-w-5xl items-start gap-6 lg:grid-cols-2">
        <Card title={t('auth.account.profile')}>
          <div className="mb-6 flex items-center gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-full bg-primary font-mono text-lg text-primary-foreground">
              {initials(user.name)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-lg font-medium">{user.name}</p>
              <p className="font-mono text-sm text-muted-foreground">
                {t('auth.account.login')}: {user.login}
              </p>
            </div>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm">
            {rows.map(([k, v, mono]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className={mono ? 'font-mono text-xs break-all' : ''}>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 border-t pt-4 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{t('auth.account.session')}.</span> {t('auth.account.session.hint')}
          </p>
        </Card>
        <div className="grid gap-6">
          <Card title={t('auth.account.password')} description={t('auth.account.password.lead')}>
            <ActionForm action={updatePassword} submitLabel={t('auth.account.password.save')} name="ganti-sandi">
              <Field label={t('auth.account.password.current')} htmlFor="current">
                <Input id="current" name="current" type="password" autoComplete="current-password" required />
              </Field>
              <Field
                label={t('auth.account.password.new')}
                htmlFor="next"
                hint={t('auth.account.password.hint', { min: MIN_PASSWORD_LENGTH })}
              >
                <Input id="next" name="next" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} />
              </Field>
              <Field label={t('auth.account.password.confirm')} htmlFor="confirm">
                <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} />
              </Field>
            </ActionForm>
          </Card>
          <Card title={t('auth.account.everywhere')} description={t('auth.account.everywhere.lead')}>
            <form action={logoutEverywhere}>
              <SubmitButton variant="outline" pendingLabel={t('auth.account.everywhere.pending')}>
                {t('auth.account.everywhere')}
              </SubmitButton>
            </form>
          </Card>
        </div>
      </div>
    </>
  )
}

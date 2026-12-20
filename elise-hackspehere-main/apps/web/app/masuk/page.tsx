import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { MonoLabel, PixelBand, Wordmark } from '@/components/elise'
import { LanguageToggle } from '@/components/language-toggle'
import { ThemeToggle } from '@/components/theme'
import { currentUser } from '@/lib/auth'
import { config } from '@/lib/config'
import { DEMO_ACCOUNTS } from '@/lib/db'
import { getT } from '@/lib/i18n'
import { AGENCY_LABEL, personaOf } from '@/lib/permissions'
import { type DemoAccount, LoginForm } from './login-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('auth.login.metaTitle') }
}

export default async function LoginPage() {
  if (await currentUser()) redirect('/beranda')
  const c = config()
  const t = await getT()
  const accounts: DemoAccount[] = DEMO_ACCOUNTS.map(a => ({
    login: a.login,
    name: a.name,
    persona: a.agency
      ? `${t('shell.demo.pemerintah')} (${AGENCY_LABEL[a.agency]})`
      : `${t(`shell.demo.${personaOf(a.role)}`)}${a.role === 'dosen' ? ` (${t('auth.login.lecturer')})` : ''}`,
  }))
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <aside className="theme-light relative hidden flex-col bg-cobalt text-white lg:flex">
        <div className="p-6">
          <Link href="/">
            <Wordmark light />
          </Link>
        </div>
        <div className="mt-auto px-6 pb-10">
          <MonoLabel className="text-white/80">{t('auth.login.eyebrow')}</MonoLabel>
          <p className="mt-5 max-w-lg text-6xl leading-[0.98] font-normal tracking-[-0.02em]">{t('auth.login.headline')}</p>
          <p className="mt-6 max-w-sm text-white/75">{t('auth.login.tagline')}</p>
        </div>
        <PixelBand seed={3} rows={4} cols={20} />
      </aside>

      <main className="relative flex flex-col justify-center px-4 py-12 sm:px-10">
        <div className="absolute top-4 right-4 flex items-center gap-3">
          <LanguageToggle />
          <ThemeToggle />
        </div>
        <div className="mb-10 lg:hidden">
          <Link href="/">
            <Wordmark />
          </Link>
        </div>
        <div className="w-full max-w-md sm:mx-auto">
          <h1 className="text-4xl font-normal tracking-[-0.02em]">{t('auth.login.title')}</h1>
          <p className="mt-2 mb-8 text-sm text-muted-foreground">
            {t('auth.login.verifierPrompt')}{' '}
            <a href={c.verifierUrl} className="text-primary underline-offset-4 hover:underline">
              {t('auth.login.verifierLink')}
            </a>
          </p>
          <LoginForm demo={c.demo ? { password: c.demoPassword, accounts } : null} />
        </div>
      </main>
    </div>
  )
}

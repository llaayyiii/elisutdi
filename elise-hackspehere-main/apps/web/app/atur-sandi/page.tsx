import type { Metadata } from 'next'
import Link from 'next/link'
import { Wordmark } from '@/components/elise'
import { LanguageToggle } from '@/components/language-toggle'
import { ThemeToggle } from '@/components/theme'
import { getT } from '@/lib/i18n'
import { MIN_PASSWORD_LENGTH } from '@/lib/password'
import { SetPasswordForm } from './form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('auth.setPassword.metaTitle'), referrer: 'no-referrer' }
}

/** Opened from a one-time link made by an admin (a new account, or a reset). */
export default async function SetPasswordPage() {
  const t = await getT()
  return (
    <main className="relative flex min-h-svh flex-col justify-center px-4 py-12 sm:px-10">
      <div className="absolute top-4 right-4 flex items-center gap-3">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md sm:mx-auto">
        <Link href="/" className="mb-10 inline-block">
          <Wordmark />
        </Link>
        <h1 className="text-4xl font-normal tracking-[-0.02em]">{t('auth.setPassword.title')}</h1>
        <div className="mt-6">
          <SetPasswordForm minLength={MIN_PASSWORD_LENGTH} />
        </div>
      </div>
    </main>
  )
}

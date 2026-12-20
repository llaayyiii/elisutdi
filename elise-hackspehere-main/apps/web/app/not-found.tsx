import Link from 'next/link'
import { Mark } from '@/components/elise'
import { getT } from '@/lib/i18n'

export default async function NotFound() {
  const t = await getT()
  return (
    <main className="grid min-h-svh place-items-center p-6 text-center">
      <div className="grid justify-items-center gap-3">
        <Mark className="h-6" />
        <p className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">404</p>
        <h1 className="text-3xl font-normal tracking-tight">{t('errors.notFound.title')}</h1>
        <Link href="/beranda" className="text-sm text-primary hover:underline">
          {t('errors.notFound.back')}
        </Link>
      </div>
    </main>
  )
}

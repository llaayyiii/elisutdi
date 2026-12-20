import Link from 'next/link'
import { ArrowLink, Mark } from '@/components/elise'
import { LanguageToggle } from '@/components/language-toggle'
import { getT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/**
 * Fixed header: logo left, nav capsule centre, call to action right. `data-tone` is switched by LandingFX to "light"
 * over white sections, which turns the logo and capsules cobalt.
 */
export async function PublicHeader({ verifierUrl, signedIn }: { verifierUrl: string; signedIn: boolean }) {
  const capsule = 'rounded-[4px] bg-black/25 p-1 backdrop-blur-md transition-colors duration-300 group-data-[tone=light]/h:bg-cobalt'
  const t = await getT()
  const nav: [string, string, boolean][] = [
    ['#cara-kerja', t('publik.nav.howItWorks'), false],
    ['#modul', t('publik.nav.modules'), false],
    ['#kegunaan', t('publik.nav.useCases'), false],
    ['/transparansi', t('publik.nav.transparency'), false],
    [verifierUrl, t('publik.nav.verify'), true],
  ]
  return (
    <header data-site-header data-tone="dark" className="group/h fixed inset-x-0 top-0 z-30">
      <div className="flex items-center justify-between gap-4 px-4 py-4 md:px-6 md:py-5">
        <Link
          href="/"
          className="inline-flex shrink-0 items-center gap-2.5 text-white transition-colors duration-300 group-data-[tone=light]/h:text-cobalt"
        >
          <Mark tone="current" alt="" className="h-5 invert group-data-[tone=light]/h:invert-0" />
          <span className="font-mono text-[15px] tracking-[0.25em]">ELISE</span>
        </Link>
        <nav aria-label={t('publik.nav.label')} className={cn('hidden items-center gap-1 text-[15px] text-white md:flex', capsule)}>
          {nav.map(([href, label, external]) => (
            <a
              key={href}
              href={href}
              className="rounded-[3px] px-4 py-2 hover:bg-white/10"
              {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <LanguageToggle className="border-white/25 bg-black/25 backdrop-blur-md transition-colors duration-300 group-data-[tone=light]/h:border-cobalt/30 group-data-[tone=light]/h:bg-white" />
          <div className={capsule}>
            <ArrowLink href={signedIn ? '/beranda' : '/masuk'} className="h-9 gap-6 text-[15px] [&>span]:size-7">
              {signedIn ? t('publik.nav.dashboard') : t('publik.nav.signIn')}
            </ArrowLink>
          </div>
        </div>
      </div>
    </header>
  )
}

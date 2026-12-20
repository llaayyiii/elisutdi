import Link from 'next/link'
import { ArrowLink, Mark, MonoLabel, PixelBand } from '@/components/elise'
import { ExploreSections } from '@/components/landing/explore-sections'
import { LandingFX } from '@/components/landing/fx'
import { ModuleCards } from '@/components/landing/module-cards'
import { NetworkCircle } from '@/components/landing/network'
import { PublicHeader } from '@/components/public-header'
import { currentUser } from '@/lib/auth'
import { config } from '@/lib/config'
import { getI18n } from '@/lib/i18n'

const H1 = 'text-[clamp(2.4rem,3.9vw,5rem)] leading-[1] font-normal tracking-[-0.01em]'
const H2 = 'text-[clamp(2.4rem,5vw,6.5rem)] leading-[1] font-normal tracking-[-0.015em]'
const H3 = 'text-[clamp(1.6rem,2.4vw,3rem)] leading-[1.05] font-normal tracking-[-0.01em]'
const BODY = 'text-[clamp(1rem,1vw,1.2rem)] leading-[1.35]'

const STEPS = ['step1', 'step2', 'step3', 'step4'] as const

const USES = ['verification', 'transactions', 'accountability', 'privacy'] as const

export default async function Landing() {
  const [user, { t }] = await Promise.all([currentUser(), getI18n()])
  const v = config().verifierUrl

  return (
    <div className="theme-light min-h-svh bg-ink text-white">
      <LandingFX />
      <PublicHeader verifierUrl={v} signedIn={!!user} />

      <main>
        <section data-tone="dark" className="relative h-svh min-h-[600px] overflow-hidden bg-cobalt">
          <div className="absolute top-[6vh] left-1/2 aspect-square w-[min(56vh,38vw)] -translate-x-1/2 max-md:top-[13vh] max-md:w-[82vw]">
            <NetworkCircle className="size-full" />
          </div>
          <div className="absolute inset-x-4 bottom-[8vh] md:inset-x-6">
            <MonoLabel className="mb-5 text-white/80">{t('publik.landing.hero.eyebrow')}</MonoLabel>
            <h1 data-split className={`max-w-[46rem] ${H1}`}>
              {t('publik.landing.hero.title')}
            </h1>
            <div className="mt-7 flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap gap-3">
                <ArrowLink href={v} external>
                  {t('publik.landing.hero.check')}
                </ArrowLink>
                <ArrowLink href={user ? '/beranda' : '/masuk'} tone="dark">
                  {user ? t('publik.nav.openDashboard') : t('publik.nav.signIn')}
                </ArrowLink>
              </div>
              <p className="hidden font-mono text-xs text-white/80 md:block">{t('publik.landing.hero.scroll')}</p>
            </div>
          </div>
        </section>

        <section
          id="cara-kerja"
          data-tone="dark"
          className="relative scroll-mt-20 overflow-hidden bg-cobalt px-4 pt-[14vh] pb-[16vh] md:px-6"
        >
          <MonoLabel className="text-white/90">{t('publik.landing.how.eyebrow')}</MonoLabel>
          <h2 data-split className={`mt-8 max-w-[56rem] ${H2}`}>
            {t('publik.landing.how.title')}
          </h2>
          <ol data-stagger className="relative mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, i) => (
              <li
                key={step}
                className="flex flex-col gap-6 rounded-[4px] bg-white/[0.12] p-5 backdrop-blur-[2px] sm:min-h-[15rem] sm:gap-0"
              >
                <span className="font-mono text-[11px] tracking-wider text-white/70">0{i + 1}</span>
                <h3 className="mt-auto text-[clamp(1.3rem,1.6vw,1.9rem)] leading-tight">{t(`publik.landing.how.${step}.title`)}</h3>
                <p className="mt-3 text-sm text-white/85">{t(`publik.landing.how.${step}.body`)}</p>
              </li>
            ))}
          </ol>
          <div className="relative mt-24 grid md:grid-cols-12">
            <div className="md:col-span-5 md:col-start-7">
              <h3 data-split className={H3}>
                {t('publik.landing.how.existing.title')}
              </h3>
              <p data-fade className={`mt-5 text-white/90 ${BODY}`}>
                {t('publik.landing.how.existing.body')}
              </p>
              <div data-fade>
                <ArrowLink href="/masuk" className="mt-8">
                  {t('publik.landing.how.tryCampus')}
                </ArrowLink>
              </div>
            </div>
          </div>
        </section>

        <PixelBand seed={11} />

        <section id="modul" data-tone="dark" className="scroll-mt-20 bg-ink">
          <div className="grid gap-10 px-4 pt-[12vh] md:grid-cols-2 md:px-6">
            <h2 data-split className="text-[clamp(3.2rem,7.5vw,9rem)] leading-[0.92] font-normal tracking-[-0.02em]">
              {t('publik.landing.modules.title1')}
              <br />
              {t('publik.landing.modules.title2')}
            </h2>
            <div className="max-w-[30rem] self-end md:justify-self-end">
              <p data-fade className={`text-white/90 ${BODY}`}>
                {t('publik.landing.modules.lead')}
              </p>
              <div data-fade>
                <ArrowLink href={v} external className="mt-6">
                  {t('publik.landing.modules.openVerifier')}
                </ArrowLink>
              </div>
            </div>
          </div>
          <ModuleCards t={t} verifierUrl={v} />
        </section>

        <ExploreSections t={t} verifierUrl={v} />

        <section id="kegunaan" data-tone="dark" className="relative scroll-mt-20 overflow-hidden bg-cobalt px-4 py-[16vh] md:px-6">
          <h2 data-split className={`max-w-[56rem] ${H2}`}>
            {t('publik.landing.uses.title')}
          </h2>
          <div className="relative mt-16 grid gap-x-12 gap-y-14 md:grid-cols-2">
            {USES.map(use => (
              <div key={use} data-fade className="max-w-[34rem]">
                <h3 className={`flex items-start gap-3 ${H3}`}>
                  <span className="mt-[0.45em] size-1.5 shrink-0 bg-white" aria-hidden />
                  {t(`publik.landing.uses.${use}.title`)}
                </h3>
                <p className={`mt-4 pl-[18px] text-white/90 ${BODY}`}>{t(`publik.landing.uses.${use}.body`)}</p>
              </div>
            ))}
          </div>
        </section>

        <section data-tone="light" className="bg-white px-4 pt-[12vh] pb-[16vh] text-cobalt md:px-6">
          <div className="flex flex-col gap-10 rounded-[4px] bg-[#e8eef8] p-6 md:flex-row md:items-end md:justify-between md:p-12">
            <div className="max-w-[44rem]">
              <MonoLabel>{t('publik.landing.start.eyebrow')}</MonoLabel>
              <h2 data-split className={`mt-6 ${H3}`}>
                {t('publik.landing.start.title')}
              </h2>
            </div>
            <div data-fade className="flex flex-wrap gap-3">
              <ArrowLink href={user ? '/beranda' : '/masuk'} tone="solid">
                {user ? t('publik.nav.openDashboard') : t('publik.nav.signIn')}
              </ArrowLink>
              <ArrowLink href={v} tone="dark" external>
                {t('publik.landing.start.check')}
              </ArrowLink>
            </div>
          </div>
        </section>
      </main>

      <footer data-tone="dark" className="px-4 pt-[12vh] pb-8 md:px-6">
        <div className="grid gap-12 md:grid-cols-4">
          <p className={`max-w-sm md:col-span-2 ${H3}`}>{t('publik.landing.footer.tagline')}</p>
          <nav aria-label={t('publik.landing.footer.access')} className="grid content-start gap-2 text-sm">
            <p className="mb-1 font-mono text-[11px] text-white/50 uppercase">{t('publik.landing.footer.access')}</p>
            <a href={v} className="hover:underline">
              {t('publik.landing.footer.verify')}
            </a>
            <a href={`${v}nilai/`} className="hover:underline">
              {t('publik.landing.footer.checkGrades')}
            </a>
            <a href={`${v}ijazah/`} className="hover:underline">
              {t('publik.landing.footer.checkDiploma')}
            </a>
            <Link href="/transparansi" className="hover:underline">
              {t('publik.landing.footer.transparency')}
            </Link>
            <Link href="/masuk" className="hover:underline">
              {t('publik.nav.signIn')}
            </Link>
          </nav>
          <nav aria-label={t('publik.landing.footer.thisPage')} className="grid content-start gap-2 text-sm">
            <p className="mb-1 font-mono text-[11px] text-white/50 uppercase">{t('publik.landing.footer.thisPage')}</p>
            <a href="#cara-kerja" className="hover:underline">
              {t('publik.nav.howItWorks')}
            </a>
            <a href="#modul" className="hover:underline">
              {t('publik.nav.modules')}
            </a>
            {(
              [
                ['flow', '#alur-penggunaan'],
                ['ai', '#fitur-ai'],
                ['cli', '#npm-cli'],
                ['research', '#research'],
              ] as const
            ).map(([key, href]) => (
              <a key={key} href={href} className="hover:underline">
                {t(`publik.explore.nav.${key}`)}
              </a>
            ))}
            <a href="#kegunaan" className="hover:underline">
              {t('publik.nav.useCases')}
            </a>
          </nav>
        </div>
        <div className="mt-[12vh] flex flex-wrap items-end justify-between gap-6 border-t border-white/10 pt-8">
          <span className="inline-flex items-end gap-4">
            <Mark tone="light" alt="" className="h-[clamp(2.5rem,5vw,5rem)]" />
            <span className="font-mono text-[clamp(2rem,5vw,5rem)] leading-none tracking-[0.2em]">ELISE</span>
          </span>
          <p className="font-mono text-[11px] text-white/50">{t('publik.footer.prototype')}</p>
        </div>
      </footer>
    </div>
  )
}

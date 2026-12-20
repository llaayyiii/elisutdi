import type { Metadata } from 'next'
import Link from 'next/link'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { Banner, Card, Hash, MonoLabel, Notice, Stat, Wordmark } from '@/components/elise'
import { AuthorityOverview, PauseHistory, ProposalList } from '@/components/governance'
import { LanguageToggle } from '@/components/language-toggle'
import { ThemeToggle } from '@/components/theme'
import { type AnchoringView, anchoringView } from '@/lib/anchoring'
import { config } from '@/lib/config'
import { governanceView } from '@/lib/governance'
import { type Format, getI18n, getT, type T } from '@/lib/i18n'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT()
  return { title: t('publik.transparency.metaTitle'), description: t('publik.transparency.metaDescription') }
}

/** Public, no login: every governance decision from the chain, its reason checked against the hash on-chain. */
export default async function TransparencyPage() {
  await connection() // read the chain per request, never at build time
  const c = config()
  const [view, anchoring, { t, f }] = await Promise.all([governanceView(), anchoringView(), getI18n()])
  const report = view.ok ? view.report : null
  const open = report?.proposals.filter(p => p.state === 'PENDING' || p.state === 'QUEUED' || p.state === 'READY').length ?? 0
  const executed = report?.proposals.filter(p => p.state === 'EXECUTED').length ?? 0
  const checked = report?.proposals.filter(p => p.reason?.matches).length ?? 0

  return (
    <div className="min-h-svh bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 md:px-8">
          <Link href="/">
            <Wordmark />
          </Link>
          <nav aria-label={t('publik.nav.label')} className="flex items-center gap-4 text-sm">
            <Link href="/" className="hover:underline">
              {t('publik.nav.home')}
            </Link>
            <a href={c.verifierUrl} className="hover:underline">
              {t('publik.nav.verify')}
            </a>
            <Link href="/masuk" className="hover:underline">
              {t('publik.nav.signIn')}
            </Link>
            <LanguageToggle />
            <ThemeToggle label={t('shell.theme.toggle')} />
          </nav>
        </div>
      </header>
      <main className="mx-auto grid max-w-7xl gap-6 px-4 py-10 md:px-8" data-page="transparansi">
        <div className="max-w-3xl">
          <MonoLabel round className="mb-3 text-primary">
            {t('publik.transparency.eyebrow')}
          </MonoLabel>
          <h1 className="text-4xl leading-tight font-normal tracking-tight md:text-5xl">{t('publik.transparency.title')}</h1>
          <p className="mt-3 text-muted-foreground">
            {t('publik.transparency.lead', {
              delay: report ? t('publik.transparency.delay', { duration: f.duration(report.authority.council.delay) }) : '',
            })}
          </p>
        </div>
        {!view.ok ? (
          <Notice>{view.error}</Notice>
        ) : (
          <>
            {view.registryError && <Banner tone="warn">{view.registryError}</Banner>}
            <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
              <Stat
                label={t('publik.transparency.stat.open')}
                value={<span data-stat="terbuka">{open}</span>}
                hint={t('publik.transparency.stat.openHint')}
              />
              <Stat
                label={t('publik.transparency.stat.executed')}
                value={<span data-stat="dijalankan">{executed}</span>}
                hint={t('publik.transparency.stat.executedHint', { count: view.report.proposals.length })}
              />
              <Stat
                label={t('publik.transparency.stat.matched')}
                value={<span data-stat="cocok">{checked}</span>}
                hint={t('publik.transparency.stat.matchedHint')}
              />
              <Stat
                label={t('publik.transparency.stat.recording')}
                value={view.report.authority.pause.paused ? t('publik.transparency.stat.paused') : t('publik.transparency.stat.running')}
                hint={
                  view.report.authority.pause.paused
                    ? t('publik.transparency.stat.pausedUntil', { date: f.dateTime(view.report.authority.pause.pausedUntil) })
                    : t('publik.transparency.stat.chainTime', { date: f.dateTime(view.report.chainTime) })
                }
              />
            </div>
            <Card title={t('publik.transparency.decisions.title')} description={t('publik.transparency.decisions.lead')}>
              <ProposalList report={view.report} explanations={view.explanations} />
            </Card>
            <AuthorityOverview report={view.report} />
            <Card title={t('publik.transparency.pauses.title')}>
              <PauseHistory report={view.report} />
            </Card>
          </>
        )}
        {anchoring && <PublicAnchorCard view={anchoring} t={t} f={f} />}
      </main>
      <footer className="border-t">
        <p className="mx-auto max-w-7xl px-4 py-6 font-mono text-[11px] text-muted-foreground md:px-8">{t('publik.footer.prototype')}</p>
      </footer>
    </div>
  )
}

const ExternalLink = ({ href, children }: { href: string | null; children: ReactNode }) =>
  href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
      {children}
    </a>
  ) : (
    children
  )

/** The consortium's latest block hash copied to the public chain (Base Sepolia), with links to the explorer. */
function PublicAnchorCard({ view, t, f }: { view: AnchoringView; t: T; f: Format }) {
  const name = view.ok && view.name ? view.name : t('publik.transparency.anchor.publicNetwork')
  return (
    <Card
      title={t('publik.transparency.anchor.title', { name })}
      description={t('publik.transparency.anchor.lead')}
      data-section="anchoring"
    >
      {!view.ok ? (
        <Notice>{view.error}</Notice>
      ) : view.latestAnchored === 0 ? (
        <Notice>{t('publik.transparency.anchor.none', { name })}</Notice>
      ) : (
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted-foreground">{t('publik.transparency.anchor.latest')}</dt>
          <dd data-anchored-block={view.latestAnchored}>
            #{view.latestAnchored}
            {view.consortiumHead !== null && view.consortiumHead > view.latestAnchored && (
              <span className="text-muted-foreground"> {t('publik.transparency.anchor.head', { block: String(view.consortiumHead) })}</span>
            )}
          </dd>
          <dt className="text-muted-foreground">{t('publik.transparency.anchor.recorded')}</dt>
          <dd>{f.dateTime(view.anchoredAt)}</dd>
          {view.publicBlock !== null && (
            <>
              <dt className="text-muted-foreground">{t('publik.transparency.anchor.recordedOn', { name })}</dt>
              <dd data-public-block={view.publicBlock}>
                <ExternalLink href={view.blockUrl}>
                  {t('publik.transparency.anchor.block', { block: String(view.publicBlock) })}
                </ExternalLink>
              </dd>
            </>
          )}
          {view.txHash && (
            <>
              <dt className="text-muted-foreground">{t('publik.transparency.anchor.tx')}</dt>
              <dd data-anchor-tx={view.txHash}>
                <ExternalLink href={view.txUrl}>
                  <Hash value={view.txHash} />
                </ExternalLink>
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">AnchorRegistry</dt>
          <dd>
            <ExternalLink href={view.registryUrl}>
              <Hash value={view.registry} />
            </ExternalLink>
            <span className="text-muted-foreground"> · chain {view.chainId}</span>
          </dd>
        </dl>
      )}
    </Card>
  )
}

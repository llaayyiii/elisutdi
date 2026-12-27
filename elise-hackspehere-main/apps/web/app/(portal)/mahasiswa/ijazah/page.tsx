import { EyeIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import { Card, Empty, Hash, Notice, PageHeader, TechDetails } from '@/components/elise'
import { HolderProofCard } from '@/components/holder-proof'
import { StudentWallet } from '@/components/student-wallet'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { requireUser } from '@/lib/auth'
import { holderTargets } from '@/lib/chain'
import { config } from '@/lib/config'
import { demoSimActive } from '@/lib/demo-mode'
import { getI18n, getT } from '@/lib/i18n'
import { campusApi } from '@/lib/services'
import { DiplomaShare } from './share'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.diploma.metaTitle') }
}

export default async function StudentDiplomaPage() {
  const user = await requireUser('/mahasiswa/ijazah')
  const { t, f } = await getI18n()
  const api = campusApi(user)
  const list = await api.diplomas()
  const active = list.ok ? list.data.find(d => !d.revoked) : undefined
  const revoked = list.ok ? list.data.filter(d => d.revoked) : []
  const detail = active ? await api.diploma(active.tokenId) : null
  const target = holderTargets()
  let demoOrigin: string | undefined
  if (demoSimActive()) {
    const h = await headers()
    const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'elisutdi.vercel.app'
    const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https')
    demoOrigin = `${proto}://${host}`
  }

  return (
    <>
      <PageHeader
        label={t('mahasiswa.label', { nim: user.nim ?? '' })}
        title={t('mahasiswa.diploma.title')}
        actions={
          <Link href="/mahasiswa/akses" className={buttonVariants({ variant: 'outline', size: 'sm' })} data-link="akses">
            <EyeIcon />
            {t('mahasiswa.access.link.diploma')}
          </Link>
        }
      >
        {t('mahasiswa.diploma.lead')}
      </PageHeader>
      {!list.ok ? (
        <Notice>{list.error}</Notice>
      ) : !active ? (
        <Empty title={t('mahasiswa.diploma.none')}>{t('mahasiswa.diploma.noneBody')}</Empty>
      ) : !detail?.ok ? (
        <Notice>{detail?.error ?? t('mahasiswa.diploma.loadFailed')}</Notice>
      ) : (
        <>
          <section className="relative overflow-hidden rounded-xl bg-cobalt p-6 text-white md:p-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="font-mono text-[11px] tracking-wider text-white/75 uppercase">{detail.data.package.vc.issuer.name}</p>
              <Badge className="bg-white/15 text-white">{t('mahasiswa.diploma.activeBadge', { id: String(detail.data.tokenId) })}</Badge>
            </div>
            <h2 className="mt-8 max-w-2xl text-2xl leading-tight font-normal md:text-3xl">
              {detail.data.package.vc.credentialSubject.achieved.title}
            </h2>
            <dl className="mt-8 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              {(
                [
                  [t('mahasiswa.diploma.fact.graduation'), f.semester(detail.data.semester)],
                  [t('mahasiswa.diploma.fact.gpa'), f.gpa(detail.data.package.vc.credentialSubject.achieved.gpa)],
                  [t('mahasiswa.diploma.fact.credits'), detail.data.package.vc.credentialSubject.achieved.credits],
                  [t('mahasiswa.diploma.fact.issued'), f.date(detail.data.package.vc.validFrom)],
                ] as [string, string | number][]
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="font-mono text-[10px] tracking-wider text-white/60 uppercase">{k}</dt>
                  <dd className="mt-1">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
          <Card title={t('mahasiswa.diploma.shareTitle')}>
            <DiplomaShare pkg={detail.data.package} verifierUrl={config().verifierUrl} demoOrigin={demoOrigin} />
            <TechDetails
              className="mt-6"
              rows={[
                [t('mahasiswa.diploma.tech.holder'), <Hash key="h" value={detail.data.holder} head={12} tail={10} />],
                [t('mahasiswa.diploma.tech.token'), `#${detail.data.tokenId}`],
                [t('mahasiswa.diploma.tech.mint'), <Hash key="t" value={detail.data.mintTx} head={12} tail={10} />],
                [t('mahasiswa.diploma.tech.courses'), String(detail.data.package.disclosures.length)],
              ]}
            />
          </Card>
          {target && (
            <StudentWallet user={user}>
              <HolderProofCard
                credential={{
                  kind: 'diploma',
                  id: detail.data.tokenId,
                  holder: detail.data.holder as `0x${string}`,
                  chainId: target.chainId,
                  contract: target.sbt,
                }}
              />
            </StudentWallet>
          )}
        </>
      )}
      {revoked.length > 0 && (
        <Card title={t('mahasiswa.diploma.revoked')} contentClassName="grid gap-2 text-sm">
          {revoked.map(d => (
            <p key={d.tokenId}>
              {t('mahasiswa.diploma.revokedRow', { id: String(d.tokenId) })}{' '}
              <span className="text-muted-foreground">{d.revoked?.reason}</span>
            </p>
          ))}
        </Card>
      )}
    </>
  )
}

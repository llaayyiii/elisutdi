import { FUND_STATE, termMeaning } from '@elise/credentials/labels'
import { CheckCircle2Icon, FileCheck2Icon, XCircleIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ConfirmAmountForm } from '@/components/confirm-amount'
import { Banner, Card, Empty, Hash, Notice, PageHeader, TechDetails } from '@/components/elise'
import { FundBadge } from '@/components/payment-badges'
import { StudentWallet } from '@/components/student-wallet'
import { buttonVariants } from '@/components/ui/button'
import { WalletCard } from '@/components/wallet'
import { requireUser } from '@/lib/auth'
import { signingTargets } from '@/lib/chain'
import { getI18n, getT, rich } from '@/lib/i18n'
import { bankApi, fundApi, fundServices, type StudentDisbursement } from '@/lib/services'
import { acknowledgeFund, registerWallet } from '../actions'
import { ScholarshipApplications } from './applications'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.funds.metaTitle') }
}

export default async function StudentFundsPage() {
  const user = await requireUser('/mahasiswa/beasiswa')
  const { t, f, locale } = await getI18n()
  // every funder's own service: KIP Kuliah from Puslapdik, a provincial scholarship, a foundation …
  const [answers, statement] = await Promise.all([
    Promise.all(fundServices().map(async f => ({ funder: f, res: await fundApi(user, f).disbursements() }))),
    bankApi(user).statement(),
  ])
  const failures = answers.filter(a => !a.res.ok).map(a => `${a.funder.name}: ${a.res.ok ? '' : a.res.error}`)
  const items: (StudentDisbursement & { funder: (typeof answers)[number]['funder'] })[] = answers.flatMap(a =>
    a.res.ok ? a.res.data.map(d => ({ ...d, funder: a.funder })) : [],
  )
  const list = { ok: true as const, data: items }
  const targets = signingTargets()
  const credits = statement.ok ? statement.data : []

  return (
    <StudentWallet user={user}>
      <PageHeader label={t('mahasiswa.label', { nim: user.nim ?? '' })} title={t('mahasiswa.funds.title')}>
        {t('mahasiswa.funds.lead')}
      </PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid gap-6">
          <ScholarshipApplications user={user} />
          {failures.length > 0 && <Notice>{failures.join(' · ')}</Notice>}
          {fundServices().length === 0 ? (
            <Notice>{t('mahasiswa.funds.noServices')}</Notice>
          ) : list.data.length === 0 ? (
            <Empty title={t('mahasiswa.funds.empty')}>{t('mahasiswa.funds.emptyBody')}</Empty>
          ) : (
            list.data.map(d => {
              const credit = d.transferSettlementId === null ? undefined : credits.find(x => x.settlementId === d.transferSettlementId)
              return (
                <Card
                  key={`${d.funder.code}:${d.fundId}:${d.semester}`}
                  title={d.fundName ?? d.fundCode ?? t('mahasiswa.funds.fallbackName')}
                  description={t('mahasiswa.funds.description', {
                    funder: d.funder.name,
                    semester: f.semester(d.semester),
                    amount: f.rupiah(d.amount),
                  })}
                  actions={<FundBadge state={d.state} />}
                  contentClassName="grid gap-4"
                  data-section="dana"
                  data-fund={d.fundCode ?? d.fundId}
                >
                  <p className="text-sm text-muted-foreground">{termMeaning(FUND_STATE[d.state], locale)}.</p>
                  <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
                    {(
                      [
                        [t('mahasiswa.funds.promised'), f.rupiah(d.amount)],
                        [t('mahasiswa.funds.credited'), credit ? f.rupiah(credit.credited) : '-'],
                        [t('mahasiswa.funds.paidOut'), f.dateTime(d.settledAt)],
                      ] as [string, string][]
                    ).map(([k, v]) => (
                      <div key={k}>
                        <dt className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">{k}</dt>
                        <dd className="mt-1 tabular-nums">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  {d.state === 'SETTLED' &&
                    (!targets ? (
                      <Notice>{t('mahasiswa.funds.noChain')}</Notice>
                    ) : (
                      <ConfirmAmountForm
                        name={`konfirmasi-dana-${d.semester}`}
                        target={{
                          kind: 'kip',
                          chainId: targets.chainId,
                          contract: targets.fund,
                          message: { fundId: d.fundId as `0x${string}`, semesterId: d.semester, nimHash: d.nimHash as `0x${string}` },
                        }}
                        recipient={d.wallet}
                        committed={d.amount}
                        suggested={credit?.credited ?? null}
                        salt={d.salt as `0x${string}`}
                        fields={{ funder: d.funder.code, fundId: d.fundId, semester: String(d.semester) }}
                        action={acknowledgeFund}
                        submitLabel={t('mahasiswa.funds.submit')}
                      />
                    ))}
                  {d.state === 'ACKNOWLEDGED' && (
                    <Banner tone="ok" icon={<CheckCircle2Icon />} data-outcome="ACKNOWLEDGED">
                      {rich(t('mahasiswa.funds.acknowledged', { date: f.dateTime(d.acknowledgedAt) }), {
                        b: c => <strong>{c}</strong>,
                      })}
                    </Banner>
                  )}
                  {d.state === 'DISPUTED' && (
                    <Banner tone="bad" icon={<XCircleIcon />} data-outcome="DISPUTED">
                      {rich(t('mahasiswa.funds.disputed', { date: f.dateTime(d.acknowledgedAt), amount: f.rupiah(d.amount) }), {
                        b: c => <strong>{c}</strong>,
                      })}
                    </Banner>
                  )}
                  {(d.state === 'ACKNOWLEDGED' || d.state === 'DISPUTED') && (
                    <div>
                      <Link
                        href={`/mahasiswa/beasiswa/bukti?pemberi=${encodeURIComponent(d.funder.code)}&dana=${d.fundId}&semester=${d.semester}`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                        data-fund-proof
                      >
                        <FileCheck2Icon /> {t('mahasiswa.funds.proof')}
                      </Link>
                    </div>
                  )}
                  {d.state === 'CANCELLED' && d.cancelReason && (
                    <Banner tone="muted">{t('mahasiswa.funds.cancelReason', { reason: d.cancelReason })}</Banner>
                  )}
                  <TechDetails
                    rows={[
                      [t('mahasiswa.funds.tech.wallet'), <Hash key="w" value={d.wallet} head={12} tail={10} />],
                      [t('mahasiswa.funds.tech.commitment'), <Hash key="a" value={d.amountHash} head={12} tail={10} />],
                      [t('mahasiswa.funds.tech.receipt'), <Hash key="r" value={d.receipt} head={12} tail={10} />],
                    ]}
                  />
                </Card>
              )
            })
          )}
        </div>
        <WalletCard
          login={user.login}
          register={registerWallet}
          purpose={t('mahasiswa.funds.wallet.purpose')}
          registeredNote={t('mahasiswa.funds.wallet.registered')}
        />
      </div>
    </StudentWallet>
  )
}

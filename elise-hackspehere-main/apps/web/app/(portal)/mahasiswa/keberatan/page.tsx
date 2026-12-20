import { CheckCircle2Icon, ClockIcon, MessageSquareWarningIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Card, Empty, Hash, Notice, PageHeader, Stat, TechDetails } from '@/components/elise'
import { ObjectionStateBadge, ObjectionTrail } from '@/components/objection-badges'
import { StudentWallet } from '@/components/student-wallet'
import { Badge } from '@/components/ui/badge'
import { WalletCard } from '@/components/wallet'
import { requireUser } from '@/lib/auth'
import { getI18n, getT, rich } from '@/lib/i18n'
import { objectionApi } from '@/lib/objections'
import { registerWallet } from '../actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.objections.metaTitle') }
}

export default async function StudentObjectionsPage() {
  const user = await requireUser('/mahasiswa/keberatan')
  const { t, f } = await getI18n()
  const res = await objectionApi(user).list()
  const list = res.ok ? res.data : []
  const open = list.filter(o => o.state !== 'RESOLVED')

  return (
    <StudentWallet user={user}>
      <PageHeader label={t('mahasiswa.label', { nim: user.nim ?? '' })} title={t('mahasiswa.objections.title')}>
        {rich(t('mahasiswa.objections.lead'), {
          link: c => (
            <Link href="/mahasiswa/nilai" className="text-primary hover:underline">
              {c}
            </Link>
          ),
        })}
      </PageHeader>
      {!res.ok && <Notice>{res.error}</Notice>}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-3">
        <Stat
          label={t('mahasiswa.objections.stat.open')}
          icon={<MessageSquareWarningIcon />}
          value={open.length}
          hint={t('mahasiswa.objections.stat.openHint')}
        />
        <Stat
          label={t('mahasiswa.objections.stat.overdue')}
          icon={<ClockIcon />}
          value={list.filter(o => o.overdue).length}
          hint={t('mahasiswa.objections.stat.overdueHint')}
        />
        <Stat
          label={t('mahasiswa.objections.stat.closed')}
          icon={<CheckCircle2Icon />}
          value={list.length - open.length}
          hint={t('mahasiswa.objections.stat.closedHint')}
        />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid gap-6" data-section="keberatan">
          {res.ok && list.length === 0 ? (
            <Card title={t('mahasiswa.objections.none')}>
              <Empty title={t('mahasiswa.objections.noneTitle')}>
                {rich(t('mahasiswa.objections.noneBody'), { b: c => <strong>{c}</strong> })}
              </Empty>
            </Card>
          ) : (
            list.map(o => (
              <Card
                key={o.id}
                data-objection={o.id}
                title={`${o.courseCode ?? t('mahasiswa.objections.grade')} ${o.courseName ?? ''}`.trim()}
                description={t('mahasiswa.objections.description', {
                  semester: f.semester(o.semester),
                  id: String(o.id),
                  date: f.date(o.filedAt),
                })}
                actions={<ObjectionStateBadge state={o.state} overdue={o.overdue} outcome={o.outcome} />}
                contentClassName="grid gap-4"
              >
                {o.state === 'RESOLVED' && o.outcome === 'DITERIMA' && (
                  <p className="text-sm text-muted-foreground">{t('mahasiswa.objections.accepted')}</p>
                )}
                <ObjectionTrail steps={o.trail} />
                <div className="flex flex-wrap items-center gap-2">
                  {o.statementOk ? (
                    <Badge tone="ok" data-statement-ok="">
                      {t('mahasiswa.objections.textOk')}
                    </Badge>
                  ) : (
                    <Badge tone="bad">{t('mahasiswa.objections.textBad')}</Badge>
                  )}
                </div>
                <TechDetails
                  rows={[
                    [t('mahasiswa.objections.tech.contract'), 'ObjectionRegistry'],
                    [t('mahasiswa.objections.tech.number'), `#${o.id}`],
                    [t('mahasiswa.objections.tech.wallet'), <Hash key="w" value={o.student} head={10} tail={8} />],
                    [t('mahasiswa.objections.tech.subject'), <Hash key="s" value={o.subject} />],
                    [t('mahasiswa.objections.tech.reasonHash'), <Hash key="e" value={o.evidenceHash} />],
                    [t('mahasiswa.objections.tech.tx'), <Hash key="t" value={o.fileTx} />],
                  ]}
                />
              </Card>
            ))
          )}
        </div>
        <WalletCard
          login={user.login}
          register={registerWallet}
          purpose={t('mahasiswa.objections.wallet.purpose')}
          registeredNote={t('mahasiswa.objections.wallet.registered')}
        />
      </div>
    </StudentWallet>
  )
}

import { FUND_STATE, termLabel } from '@elise/credentials/labels'
import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Notice } from '@/components/elise'
import { KwitansiSheet, type SheetState } from '@/components/kwitansi-sheet'
import { buttonVariants } from '@/components/ui/button'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { fundProof } from '@/lib/kwitansi'
import { fundApi, fundService } from '@/lib/services'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('documents.fundProof.metaTitle') }
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''

/** Proof of receipt of one disbursement, once the student acknowledged (or disputed) it. */
export default async function FundProofPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const user = await requireUser('/mahasiswa/beasiswa')
  const [sp, { t, f, locale }] = await Promise.all([searchParams, getI18n()])
  const back = (
    <Link href="/mahasiswa/beasiswa" className={buttonVariants({ variant: 'ghost', size: 'sm' })} data-print-hide>
      <ArrowLeftIcon /> {t('documents.fundProof.back')}
    </Link>
  )
  const funder = fundService(one(sp.pemberi))
  const res = funder ? await fundApi(user, funder).disbursements() : null
  const d = res?.ok ? res.data.find(x => x.fundId === one(sp.dana) && String(x.semester) === one(sp.semester)) : undefined
  if (!funder || !d || (d.state !== 'ACKNOWLEDGED' && d.state !== 'DISPUTED'))
    return (
      <>
        <div>{back}</div>
        <Notice>{res && !res.ok ? res.error : t('documents.fundProof.unavailable')}</Notice>
      </>
    )
  const proof = fundProof(d, funder, user.name)
  const states: SheetState[] = [
    {
      id: 'approved',
      label: t('documents.fundProof.state.approved'),
      tone: 'ok',
      detail: t('documents.fundProof.state.approved.detail'),
    },
    {
      id: 'bank',
      label: t('documents.kwitansi.state.bankPaid'),
      tone: 'ok',
      detail: t('documents.fundProof.state.paid.detail', { date: f.dateTime(d.settledAt) }),
    },
    d.state === 'ACKNOWLEDGED'
      ? {
          id: 'ACKNOWLEDGED',
          label: termLabel(FUND_STATE.ACKNOWLEDGED, locale),
          tone: 'ok',
          detail: t('documents.fundProof.state.acknowledged.detail', { date: f.dateTime(d.acknowledgedAt) }),
        }
      : {
          id: 'DISPUTED',
          label: termLabel(FUND_STATE.DISPUTED, locale),
          tone: 'bad',
          detail: t('documents.fundProof.state.disputed.detail', { amount: f.rupiah(d.amount), date: f.dateTime(d.acknowledgedAt) }),
        },
  ]
  return (
    <>
      <div>{back}</div>
      <KwitansiSheet
        title={t('documents.fundProof.title')}
        number={proof?.number ?? '-'}
        rows={[
          [t('documents.fundProof.row.recipient'), t('documents.kwitansi.row.fromNamed', { name: user.name, nim: d.nim })],
          [t('documents.kwitansi.row.program'), d.program ? programName(d.program) : '-'],
          [t('documents.fundProof.row.fund'), d.fundName ?? d.fundCode ?? '-'],
          [t('documents.fundProof.row.funder'), funder.name],
          [t('documents.fundProof.row.semester'), f.semester(d.semester)],
          [
            t('documents.fundProof.row.promised'),
            <span key="a" className="font-medium tabular-nums">
              {f.rupiah(d.amount)}
            </span>,
          ],
        ]}
        states={states}
        link={proof?.link ?? null}
        linkLabel={t('documents.fundProof.linkLabel')}
      />
    </>
  )
}

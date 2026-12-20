// One payment's kwitansi page, shared by the student, campus and government routes. The gateway decides what the
// viewer may see (a clean payment comes back redacted for the government, without NIM or salts and so without a link).
import { ArrowLeftIcon } from 'lucide-react'
import Link from 'next/link'
import { Notice } from '@/components/elise'
import { KwitansiSheet, paymentSheet } from '@/components/kwitansi-sheet'
import { buttonVariants } from '@/components/ui/button'
import { getI18n } from '@/lib/i18n'
import { type KwitansiKind, paymentKwitansi } from '@/lib/kwitansi'
import type { PortalUser } from '@/lib/permissions'

export async function KwitansiPage({
  user,
  receipt,
  kind,
  name,
  back,
  requireConfirmedRefund = false,
}: {
  user: PortalUser
  receipt: string
  kind: KwitansiKind
  /** the payer's name, where the viewer knows it */
  name?: string
  back: { href: string; label: string }
  /** students get a refund kwitansi only once they have confirmed (or disputed) the refund */
  requireConfirmedRefund?: boolean
}) {
  const [k, i18n] = await Promise.all([paymentKwitansi(user, receipt, kind, name), getI18n()])
  const { t } = i18n
  const backLink = (
    <Link href={back.href} className={buttonVariants({ variant: 'ghost', size: 'sm' })} data-print-hide>
      <ArrowLeftIcon /> {back.label}
    </Link>
  )
  if (!k.ok)
    return (
      <>
        <div>{backLink}</div>
        <Notice>{k.status === 404 || k.status === 403 ? t('documents.kwitansi.notFound') : k.error}</Notice>
      </>
    )
  if (kind === 'refund' && requireConfirmedRefund && k.detail.refund?.state === 'REFUND_RECORDED')
    return (
      <>
        <div>{backLink}</div>
        <Notice>{t('documents.kwitansi.refundAfterConfirm')}</Notice>
      </>
    )
  const { rows, states } = paymentSheet(k, { name, nim: k.detail.nim }, i18n)
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">{backLink}</div>
      <KwitansiSheet
        title={kind === 'refund' ? t('documents.kwitansi.title.refund') : t('documents.kwitansi.title.payment')}
        number={k.number}
        rows={rows}
        states={states}
        link={k.link}
        note={k.detail.redacted ? t('documents.kwitansi.redacted') : undefined}
      />
    </>
  )
}

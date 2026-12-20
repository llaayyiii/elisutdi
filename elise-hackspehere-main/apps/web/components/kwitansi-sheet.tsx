// The printable kwitansi sheet: what was paid (or received), the on-chain states, and the verifier link + QR. The same
// sheet for the student, the campus and the government; the page decides what it may show.
import { CheckCircle2Icon, CircleDashedIcon, XCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Mark } from '@/components/elise'
import { PrintButton, QrLink } from '@/components/qr-link'
import { programName } from '@/lib/config'
import { type Format, getT, type T } from '@/lib/i18n'
import type { KwitansiView } from '@/lib/kwitansi'
import { cn } from '@/lib/utils'

/** One chain state on the sheet; `id` is language-neutral (it becomes `data-state`), the label is in the viewer's language. */
export type SheetState = { id: string; label: string; tone: 'ok' | 'warn' | 'bad'; detail: string }

const ICON = { ok: CheckCircle2Icon, warn: CircleDashedIcon, bad: XCircleIcon }
const TONE = { ok: 'text-ok-foreground bg-ok', warn: 'text-warn-foreground bg-warn', bad: 'text-bad-foreground bg-bad' }

export async function KwitansiSheet({
  title,
  number,
  rows,
  states,
  link,
  linkLabel,
  note,
}: {
  title: string
  number: string
  rows: [string, ReactNode][]
  states: SheetState[]
  link: string | null
  /** what the link checks, as in "to check {what}"; defaults to "this receipt" */
  linkLabel?: string
  note?: ReactNode
}) {
  const t = await getT()
  return (
    <article
      data-print-area
      data-kwitansi={number}
      className="mx-auto grid w-full max-w-3xl gap-6 rounded-xl border bg-card p-6 text-card-foreground md:p-10"
    >
      <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-5">
        <div className="flex items-center gap-3">
          <Mark alt="" className="h-5" />
          <div>
            <p className="font-mono text-[11px] tracking-[0.25em]">ELISE</p>
            <p className="text-xs text-muted-foreground">{t('documents.kwitansi.tagline')}</p>
          </div>
        </div>
        <div className="text-right">
          <h1 className="text-xl font-medium">{title}</h1>
          <p className="font-mono text-sm" data-kwitansi-number>
            {t('documents.kwitansi.number', { number })}
          </p>
        </div>
      </header>
      <dl className="grid grid-cols-[minmax(8rem,auto)_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <section className="grid gap-2" aria-label={t('documents.kwitansi.onNetwork')}>
        <p className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">{t('documents.kwitansi.onNetwork')}</p>
        <ul className="grid gap-2">
          {states.map(s => {
            const Icon = ICON[s.tone]
            return (
              <li key={s.id} className="flex items-start gap-3 rounded-lg border p-3 text-sm" data-state={s.id} data-tone={s.tone}>
                <span className={cn('grid size-7 shrink-0 place-items-center rounded-full', TONE[s.tone])}>
                  <Icon className="size-4" />
                </span>
                <span>
                  <span className="block font-medium">{s.label}</span>
                  <span className="block text-muted-foreground">{s.detail}</span>
                </span>
              </li>
            )
          })}
        </ul>
      </section>
      {link ? (
        <section className="grid gap-2 border-t pt-5">
          <QrLink link={link} label={linkLabel ?? t('documents.kwitansi.linkLabel')} />
        </section>
      ) : null}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs text-muted-foreground">
        <span>{t('documents.kwitansi.footer')}</span>
        <PrintButton />
      </footer>
    </article>
  )
}

/** Rows and chain states of a payment or refund kwitansi, in the viewer's language. */
export function paymentSheet(
  k: Extract<KwitansiView, { ok: true }>,
  who: { name?: string; nim: string | null },
  { t, f }: { t: T; f: Format },
) {
  const d = k.detail
  const refund = d.refund
  const fee = t(`documents.fee.${d.feeType}`)
  const semester = f.semester(d.semester)
  const rows: [string, ReactNode][] = [
    [
      t('documents.kwitansi.row.from'),
      who.nim
        ? who.name
          ? t('documents.kwitansi.row.fromNamed', { name: who.name, nim: who.nim })
          : t('documents.kwitansi.row.fromNim', { nim: who.nim })
        : t('documents.kwitansi.row.fromMasked', { nim: d.nimMasked ?? '-' }),
    ],
    [t('documents.kwitansi.row.program'), programName(d.program)],
    [
      t('documents.kwitansi.row.for'),
      d.golongan
        ? t('documents.kwitansi.row.forValueBand', { fee, semester, band: String(d.golongan) })
        : t('documents.kwitansi.row.forValue', { fee, semester }),
    ],
    [
      t('documents.kwitansi.row.paidBy'),
      d.payer === 'KIP' ? t('documents.kwitansi.row.paidByFund') : t('documents.kwitansi.row.paidByStudent'),
    ],
    [
      t('documents.kwitansi.row.amount'),
      <span key="a" className="font-medium tabular-nums">
        {f.rupiah(d.amount)}
      </span>,
    ],
    [t('documents.kwitansi.row.paidAt'), f.dateTime(d.paidAt)],
    [t('documents.kwitansi.row.bank'), t('documents.kwitansi.row.bankValue')],
  ]
  if (k.kind === 'refund' && refund)
    rows.push(
      [
        t('documents.kwitansi.row.refund'),
        <span key="r" className="font-medium tabular-nums">
          {f.rupiah(refund.amount)}
        </span>,
      ],
      [t('documents.kwitansi.row.refundAt'), f.dateTime(refund.at)],
    )
  const bankPaid = t('documents.kwitansi.state.bankPaid')
  const states: SheetState[] = [
    d.chain.bankAt
      ? {
          id: 'bank',
          label: bankPaid,
          tone: 'ok',
          detail: t('documents.kwitansi.state.bankPaid.ok', { date: f.dateTime(d.chain.bankAt) }),
        }
      : { id: 'bank', label: bankPaid, tone: 'bad', detail: t('documents.kwitansi.state.bankPaid.missing') },
    !d.chain.campusAt && refund
      ? {
          id: 'campus-refunded',
          label: t('documents.kwitansi.state.notBookedRefunded'),
          tone: 'ok',
          detail: t('documents.kwitansi.state.notBookedRefunded.detail'),
        }
      : d.chain.campusAt
        ? {
            id: 'campus',
            label: t('documents.kwitansi.state.booked'),
            tone: 'ok',
            detail: t('documents.kwitansi.state.booked.detail', { date: f.dateTime(d.chain.campusAt) }),
          }
        : {
            id: 'campus-missing',
            label: t('documents.kwitansi.state.unbooked'),
            tone: 'bad',
            detail: t('documents.kwitansi.state.unbooked.detail'),
          },
  ]
  if (refund)
    states.push(
      refund.state === 'REFUND_CONFIRMED'
        ? {
            id: refund.state,
            label: t('documents.refund.REFUND_CONFIRMED'),
            tone: 'ok',
            detail: t('documents.kwitansi.state.refundConfirmed.detail', { amount: f.rupiah(refund.amount) }),
          }
        : refund.state === 'REFUND_DISPUTED'
          ? {
              id: refund.state,
              label: t('documents.refund.REFUND_DISPUTED'),
              tone: 'bad',
              detail: t('documents.kwitansi.state.refundDisputed.detail'),
            }
          : {
              id: refund.state,
              label: t('documents.refund.REFUND_RECORDED'),
              tone: 'warn',
              detail: t('documents.kwitansi.state.refundRecorded.detail', { amount: f.rupiah(refund.amount) }),
            },
    )
  return { rows, states }
}

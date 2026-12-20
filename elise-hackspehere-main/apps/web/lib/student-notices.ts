// What a student should act on about money and their card, for the home page's "Needs attention": a refund or a
// scholarship waiting for their signature, an unpaid bill, a recent "Received short" with what to do next, a KTM about
// to expire, an objection the campus answered. Pure: the page reads the services and passes what it got.
import type { AttentionItem } from '@/components/attention'
import type { Format } from './i18n/format.ts'
import type { T } from './i18n/messages/index.ts'
import type { ObjectionView } from './objections.ts'
import type { CardSummary, RefundView, Settlement, StudentDisbursement, Tariff } from './services.ts'

/** Notices about a "Received short" or a decided objection stay this long. */
export const RECENT_SEC = 30 * 86_400
/** A KTM this close to its end date is flagged. */
export const CARD_SOON_SEC = 30 * 86_400

export type NoticeInput = {
  now: number
  /** the semesters the portal shows (ELISE_SEMESTERS); bills are for the latest */
  semesters: number[]
  graduated: boolean
  refunds: RefundView[]
  disbursements: (StudentDisbursement & { funderName: string })[]
  settlements: Settlement[]
  fees: Tariff[]
  cards: CardSummary[]
  objections: ObjectionView[]
}

export type Notice = AttentionItem & { id: string }

const fundName = (t: T, d: NoticeInput['disbursements'][number]) => d.fundName ?? d.fundCode ?? t('mahasiswa.notices.fundFallback')
const seconds = (iso: string | undefined) => (iso ? Math.floor(new Date(iso).getTime() / 1000) : Number.NaN)

/** The notices in the reader's language: `t` and `f` from getI18n() (or createT/makeFormat in tests). */
export function studentNotices(input: NoticeInput, t: T, f: Format): Notice[] {
  const { now } = input
  const out: Notice[] = []

  for (const r of input.refunds) {
    const semester = r.semester ? f.semester(r.semester) : null
    if (r.onChain === 'REFUND_RECORDED')
      out.push({
        id: `refund-menunggu:${r.receipt}`,
        tone: 'todo',
        title: t('mahasiswa.notices.refundWaiting', { amount: f.rupiah(r.amount) }),
        detail: semester ? t('mahasiswa.notices.refundWaitingDetailFor', { semester }) : t('mahasiswa.notices.refundWaitingDetail'),
        href: '/mahasiswa/pembayaran',
        action: t('mahasiswa.notices.confirm'),
      })
    // the refund's record has no time of its own: the request time stands in (refunds settle within minutes)
    else if (r.onChain === 'REFUND_DISPUTED' && !(now - seconds(r.requestedAt) > RECENT_SEC))
      out.push({
        id: `refund-kurang:${r.receipt}`,
        tone: 'warn',
        title: t('mahasiswa.notices.refundShort'),
        detail: semester
          ? t('mahasiswa.notices.refundShortDetailFor', { amount: f.rupiah(r.amount), semester })
          : t('mahasiswa.notices.refundShortDetail', { amount: f.rupiah(r.amount) }),
        href: `/mahasiswa/pembayaran/kwitansi/${r.receipt}?jenis=refund`,
        action: t('mahasiswa.notices.refundReceipt'),
      })
  }

  for (const d of input.disbursements) {
    const fund = fundName(t, d)
    const vars = { funder: d.funderName, amount: f.rupiah(d.amount), semester: f.semester(d.semester) }
    if (d.state === 'SETTLED') {
      const late = d.acknowledgement === 'OVERDUE' || (d.ackDueAt !== null && d.ackDueAt < now)
      out.push({
        id: `dana-menunggu:${d.fundId}:${d.semester}`,
        tone: late ? 'warn' : 'todo',
        title: late ? t('mahasiswa.notices.fundLate', { fund }) : t('mahasiswa.notices.fundWaiting', { fund }),
        detail: !d.ackDueAt
          ? t('mahasiswa.notices.fundWaitingDetail', vars)
          : late
            ? t('mahasiswa.notices.fundWaitingDetailLate', { ...vars, date: f.date(d.ackDueAt) })
            : t('mahasiswa.notices.fundWaitingDetailBy', { ...vars, date: f.date(d.ackDueAt) }),
        href: '/mahasiswa/beasiswa',
        action: t('mahasiswa.notices.confirmFunds'),
      })
    } else if (d.state === 'DISPUTED' && d.acknowledgedAt !== null && now - d.acknowledgedAt <= RECENT_SEC)
      out.push({
        id: `dana-kurang:${d.fundId}:${d.semester}`,
        tone: 'warn',
        title: t('mahasiswa.notices.fundShort', { fund }),
        detail: t('mahasiswa.notices.fundShortDetail', { amount: vars.amount, funder: d.funderName }),
        href: '/mahasiswa/beasiswa',
        action: t('mahasiswa.notices.viewProof'),
      })
  }

  // bills: the latest semester's UKT, and the graduation fee once the student has a yudisium decision
  const semester = input.semesters.at(-1)
  if (semester !== undefined) {
    const paid = new Set(input.settlements.filter(s => s.kind === 'PAYMENT').map(s => `${s.fee_type}:${s.semester}`))
    const due = new Map<string, number[]>()
    for (const x of input.fees) {
      if (x.academicYear !== Math.floor(semester / 10) || !x.current) continue
      if (x.feeType !== 'UKT' && !(x.feeType === 'WISUDA' && input.graduated)) continue
      if (paid.has(`${x.feeType}:${semester}`)) continue
      due.set(x.feeType, [...(due.get(x.feeType) ?? []), x.current.amount])
    }
    for (const [feeType, amounts] of due) {
      const min = Math.min(...amounts)
      const max = Math.max(...amounts)
      out.push({
        id: `tagihan:${feeType}:${semester}`,
        tone: 'todo',
        title: t('mahasiswa.notices.billDue', {
          fee: t(`mahasiswa.payments.fee.${feeType as Tariff['feeType']}`),
          semester: f.semester(semester),
        }),
        detail:
          min === max
            ? t('mahasiswa.notices.billDetail', { amount: f.rupiah(min) })
            : t('mahasiswa.notices.billDetailRange', { min: f.rupiah(min), max: f.rupiah(max) }),
        href: '/mahasiswa/pembayaran',
        action: t('mahasiswa.notices.pay'),
      })
    }
  }

  for (const c of input.cards) {
    if (c.state !== 'AKTIF' || c.validUntil - now > CARD_SOON_SEC) continue
    const days = Math.max(0, Math.ceil((c.validUntil - now) / 86_400))
    const id = String(c.cardId)
    out.push({
      id: `ktm-berakhir:${c.cardId}`,
      tone: 'warn',
      title: days ? t('mahasiswa.notices.cardEnds', { id, count: days }) : t('mahasiswa.notices.cardEndsToday', { id }),
      detail: t('mahasiswa.notices.cardEndsDetail', { date: f.date(c.validUntil) }),
      href: '/mahasiswa/ktm',
      action: t('mahasiswa.home.notice.view'),
    })
  }

  for (const o of input.objections) {
    const course = o.courseCode ?? t('mahasiswa.notices.aGrade')
    if (o.state === 'RESPONDED')
      out.push({
        id: `keberatan-dijawab:${o.id}`,
        tone: 'todo',
        title: t('mahasiswa.notices.objectionAnswered', { course }),
        detail: t('mahasiswa.notices.objectionAnsweredDetail'),
        href: '/mahasiswa/keberatan',
        action: t('mahasiswa.notices.read'),
      })
    else if (o.state === 'RESOLVED' && now - o.updatedAt <= RECENT_SEC) {
      const accepted = o.outcome === 'DITERIMA'
      out.push({
        id: `keberatan-selesai:${o.id}`,
        tone: 'info',
        title: accepted ? t('mahasiswa.notices.objectionAccepted', { course }) : t('mahasiswa.notices.objectionRejected', { course }),
        detail: accepted ? t('mahasiswa.notices.objectionAcceptedDetail') : t('mahasiswa.notices.objectionRejectedDetail'),
        href: '/mahasiswa/keberatan',
        action: t('mahasiswa.notices.read'),
      })
    }
  }
  return out
}

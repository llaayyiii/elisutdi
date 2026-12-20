'use client'
// Payment and fund states as badges, the same words on every page: what the chain says about a receipt, its refund,
// the bank's flags and a fund disbursement. The words for the locale come from the glossary
// (@elise/credentials/labels) and lib/payment-labels; only the tones are decided here.
import { APPLICATION_STATUS, CONFIRMATION, FUND_STATE, LEDGER_STATE, termLabel, termMeaning } from '@elise/credentials/labels'
import { Badge } from '@/components/ui/badge'
import { useI18n } from '@/lib/i18n/client'
import { flagLabel, refundLabel } from '@/lib/payment-labels'
import type { ApplicationStatus } from '@/lib/scholarships'
import type { Acknowledgement, DisbursementState, Flag, LedgerRow, RefundState } from '@/lib/services'

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral' | 'outline'

const LEDGER_TONE: Record<LedgerRow['state'], Tone> = {
  COCOK: 'ok',
  'TIDAK DICATAT KAMPUS': 'bad',
  'TANPA KONFIRMASI BANK': 'bad',
  'DIHAPUS DARI BUKU KAMPUS': 'bad',
}

/** The receipt's state on PaymentLedger; `data-ledger` carries the raw value. */
export function LedgerBadge({ state }: { state: LedgerRow['state'] }) {
  const { locale } = useI18n()
  return (
    <Badge tone={LEDGER_TONE[state]} data-ledger={state} title={termMeaning(LEDGER_STATE[state], locale)}>
      {termLabel(LEDGER_STATE[state], locale)}
    </Badge>
  )
}

const REFUND_TONE: Record<RefundState, Tone> = { REFUND_RECORDED: 'warn', REFUND_CONFIRMED: 'ok', REFUND_DISPUTED: 'bad' }

export function RefundBadge({ state }: { state: RefundState | 'REQUESTED' }) {
  const { t, locale } = useI18n()
  return (
    <Badge
      tone={state === 'REQUESTED' ? 'info' : REFUND_TONE[state]}
      data-refund={state}
      title={state === 'REQUESTED' ? undefined : t('common.contractStatus', { code: state })}
    >
      {refundLabel(t, locale, state)}
    </Badge>
  )
}

export function FlagBadge({ kind }: { kind: Flag['kind'] }) {
  const { t } = useI18n()
  return (
    <Badge tone={kind === 'TARIF_BELUM_TERBIT' ? 'warn' : 'bad'} data-flag={kind}>
      {flagLabel(t, kind)}
    </Badge>
  )
}

const FUND_TONE: Record<DisbursementState, Tone> = {
  NONE: 'outline',
  AUTHORIZED: 'info',
  SETTLED: 'warn',
  ACKNOWLEDGED: 'ok',
  DISPUTED: 'bad',
  CANCELLED: 'neutral',
}

/** EducationFund state of a disbursement; `data-fund-state` carries the raw value, the tooltip the contract's code. */
export function FundBadge({ state }: { state: DisbursementState }) {
  const { t, locale } = useI18n()
  return (
    <Badge tone={FUND_TONE[state]} data-fund-state={state} title={t('common.contractStatus', { code: state })}>
      {termLabel(FUND_STATE[state], locale)}
    </Badge>
  )
}

const ACK_TONE: Record<Exclude<Acknowledgement, null>, Tone> = { PENDING: 'warn', OVERDUE: 'bad', ACKNOWLEDGED: 'ok', DISPUTED: 'bad' }

export function AckBadge({ status }: { status: Acknowledgement }) {
  const { locale } = useI18n()
  return status ? (
    <Badge tone={ACK_TONE[status]}>{termLabel(CONFIRMATION[status], locale)}</Badge>
  ) : (
    <span className="text-muted-foreground">-</span>
  )
}

const APPLICATION_TONE = { DIAJUKAN: 'warn', DIVERIFIKASI_KAMPUS: 'info', DISETUJUI: 'ok', DITOLAK: 'bad' } as const

/** A scholarship application's status; `data-application-status` carries the code for tests. */
export function ApplicationBadge({ status }: { status: ApplicationStatus }) {
  const { locale } = useI18n()
  return (
    <Badge tone={APPLICATION_TONE[status]} data-application-status={status} title={termMeaning(APPLICATION_STATUS[status], locale)}>
      {termLabel(APPLICATION_STATUS[status], locale)}
    </Badge>
  )
}

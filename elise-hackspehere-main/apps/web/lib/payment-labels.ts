// Plain words for fee types, the bank's flags, payers and refunds, shared by the badges on the pages and the exported
// reports. Pure: the caller passes its translator (`t` from getI18n() or useI18n()), so the words follow its locale.
import { type Locale, REFUND_STATE, termLabel } from '@elise/credentials/labels'
import type { T } from './i18n/messages/index.ts'
import type { FeeType, Flag, RefundState } from './services.ts'

/** Every fee type, in display order (the same list as FEE_TYPES in lib/services, kept here so this file stays pure). */
export const FEES = ['UKT', 'SPI_IPI', 'WISUDA', 'KKN', 'DENDA', 'LAINNYA'] as const satisfies readonly FeeType[]

/** "Tuition (UKT)" / "UKT"; an unknown type comes back as given. */
export const feeLabel = (t: T, fee: string) =>
  (FEES as readonly string[]).includes(fee) ? t(`common.payments.fee.${fee as FeeType}`) : fee

export const flagLabel = (t: T, kind: Flag['kind']) => t(`common.payments.flag.${kind}`)

/** Who paid, in words: "Student" / "Scholarship / aid", "-" when unknown. */
export const payerText = (t: T, payer: 'MAHASISWA' | 'KIP' | null | undefined) =>
  payer === 'KIP' ? t('common.payments.payer.fund') : payer === 'MAHASISWA' ? t('common.payments.payer.student') : '-'

/** Payer KIP in a receipt means "paid by an education fund" (KIP Kuliah or any other funder's payout). */
export const payerLabel = (t: T, payer: string | null, self = false) =>
  payer === 'KIP' ? t('common.payments.payer.fundInline') : self ? t('common.payments.payer.you') : t('common.payments.payer.student')

/** " · group 3" for fee types charged per golongan; nothing for flat fees (golongan 0 = no group). */
export const golonganSuffix = (t: T, golongan: number | null | undefined) =>
  golongan ? ` · ${t('common.payments.golongan', { n: golongan })}` : ''

/** "Refund received in full" etc.: the glossary word for the recipient's confirmation, after "Refund". */
export const refundLabel = (t: T, locale: Locale, state: RefundState | 'REQUESTED') =>
  state === 'REQUESTED'
    ? t('common.payments.refund.requested')
    : t('common.payments.refund.state', { state: termLabel(REFUND_STATE[state], locale).toLowerCase() })

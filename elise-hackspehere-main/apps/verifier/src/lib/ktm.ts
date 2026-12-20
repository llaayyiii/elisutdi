// What the verifier may say about a KTM holder's academic status. The signed card says "aktif" or "cuti" as of the day
// it was issued; only the card's on-chain state says whether that still holds, so a revoked, replaced, expired or
// forged card never reads as "Active student".
import type { CardOutcome, CardStatus } from '@elise/credentials'
import { createT, type Locale } from './i18n.ts'

export function academicStatusLabel(outcome: CardOutcome, signed: CardStatus, locale: Locale = 'en'): string {
  const t = createT(locale)
  const status = t(signed === 'aktif' ? 'ktm.academic.asIssued.active' : 'ktm.academic.asIssued.leave')
  switch (outcome) {
    case 'aktif':
      return t(signed === 'aktif' ? 'ktm.academic.active' : 'ktm.academic.leave')
    case 'kedaluwarsa':
      return t('ktm.academic.expired', { status })
    case 'dicabut':
      return t('ktm.academic.revoked', { status })
    case 'digantikan':
      return t('ktm.academic.replaced', { status })
    default:
      return t('ktm.academic.unverified')
  }
}

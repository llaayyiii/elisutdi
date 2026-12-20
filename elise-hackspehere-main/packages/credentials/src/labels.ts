// The one glossary of status words both apps show (docs/istilah.md is the same table for readers). Each entry: the
// Indonesian label, the English label, the contract's own enum name, and what it means in each language. Contract
// enums and on-chain data keep their names; only the words people read come from here. Pick the words for a locale
// with termLabel/termMeaning; the code only appears in technical details.

export type Term = { label: string; en: string; code: string; meaning: string; meaningEn: string }
export type Locale = 'en' | 'id'

/** AcademicAnchor.Status of one program × semester report (the TS names in @elise/chain STATUS). */
export const REPORT_STATUS = {
  MENUNGGU: {
    label: 'Menunggu pemeriksaan',
    en: 'Awaiting review',
    code: 'PENDING',
    meaning: 'Kampus sudah melapor; PDDikti belum menghitung ulang laporannya, atau ronde masih terbuka',
    meaningEn: 'The campus has reported; PDDikti has not rechecked the report yet',
  },
  SELARAS: {
    label: 'Terverifikasi',
    en: 'Verified',
    code: 'ALIGNED',
    meaning: 'Root Merkle kampus dan root yang dihitung PDDikti dari Neo Feeder sama',
    meaningEn: 'The campus report and the data PDDikti received match exactly',
  },
  SELISIH: {
    label: 'Data berbeda',
    en: 'Data differs',
    code: 'DISCREPANCY',
    meaning: 'Root kampus dan root PDDikti berbeda: data yang dikirim ke PDDikti tidak sama dengan laporan kampus',
    meaningEn: 'The campus report and the data PDDikti received are different',
  },
} as const satisfies Record<string, Term>
export type ReportStatusCode = keyof typeof REPORT_STATUS

/** EducationFund.State of one scholarship disbursement. */
export const FUND_STATE = {
  NONE: {
    label: 'Belum disetujui',
    en: 'Not approved',
    code: 'NONE',
    meaning: 'Belum ada otorisasi di chain',
    meaningEn: 'Not approved yet',
  },
  AUTHORIZED: {
    label: 'Disetujui',
    en: 'Approved',
    code: 'AUTHORIZED',
    meaning: 'Lolos cek data dan diotorisasi pemberi dana',
    meaningEn: 'Passed the data check and approved by the funder',
  },
  SETTLED: {
    label: 'Dibayar bank, menunggu konfirmasi',
    en: 'Paid by the bank, awaiting confirmation',
    code: 'SETTLED',
    meaning: 'Bank sudah mencairkan; penerima belum menandatangani jumlah yang diterima',
    meaningEn: 'The bank has paid; the recipient has not confirmed the amount received yet',
  },
  ACKNOWLEDGED: {
    label: 'Diterima utuh',
    en: 'Received in full',
    code: 'ACKNOWLEDGED',
    meaning: 'Penerima menandatangani jumlah yang sama dengan yang dijanjikan',
    meaningEn: 'The recipient confirmed receiving the promised amount',
  },
  DISPUTED: {
    label: 'Diterima kurang',
    en: 'Received short',
    code: 'DISPUTED',
    meaning: 'Penerima menandatangani jumlah yang berbeda dari yang dijanjikan',
    meaningEn: 'The recipient confirmed receiving a different amount than promised',
  },
  CANCELLED: {
    label: 'Dibatalkan',
    en: 'Cancelled',
    code: 'CANCELLED',
    meaning: 'Otorisasi dibatalkan sebelum dibayar',
    meaningEn: 'The approval was cancelled before payment',
  },
} as const satisfies Record<string, Term>
export type FundStateCode = keyof typeof FUND_STATE

/** PaymentLedger.RefundState of a refunded payment. */
export const REFUND_STATE = {
  NONE: {
    label: 'Tanpa refund',
    en: 'No refund',
    code: 'NONE',
    meaning: 'Pembayaran ini tidak direfund',
    meaningEn: 'This payment was not refunded',
  },
  REFUND_RECORDED: {
    label: 'Menunggu konfirmasi',
    en: 'Awaiting confirmation',
    code: 'REFUND_RECORDED',
    meaning: 'Bank mengembalikan uangnya; penerima belum menandatangani jumlah yang diterima',
    meaningEn: 'The bank returned the money; the recipient has not confirmed the amount yet',
  },
  REFUND_CONFIRMED: {
    label: 'Diterima utuh',
    en: 'Received in full',
    code: 'REFUND_CONFIRMED',
    meaning: 'Penerima menandatangani jumlah refund yang sama dengan yang dicatat bank',
    meaningEn: 'The recipient confirmed receiving the refund amount the bank recorded',
  },
  REFUND_DISPUTED: {
    label: 'Diterima kurang',
    en: 'Received short',
    code: 'REFUND_DISPUTED',
    meaning: 'Penerima menandatangani jumlah refund yang berbeda dari yang dicatat bank',
    meaningEn: 'The recipient confirmed receiving a different refund amount than the bank recorded',
  },
} as const satisfies Record<string, Term>
export type RefundStateCode = keyof typeof REFUND_STATE

/** A recipient's confirmation of money received (scholarship or refund), as the services summarise it. */
export const CONFIRMATION = {
  PENDING: {
    label: 'Menunggu konfirmasi',
    en: 'Awaiting confirmation',
    code: 'PENDING',
    meaning: 'Penerima belum mengonfirmasi',
    meaningEn: 'The recipient has not confirmed yet',
  },
  OVERDUE: {
    label: 'Lewat tenggat',
    en: 'Overdue',
    code: 'OVERDUE',
    meaning: 'Penerima belum mengonfirmasi dan tenggatnya sudah lewat',
    meaningEn: 'The recipient has not confirmed and the deadline has passed',
  },
  ACKNOWLEDGED: FUND_STATE.ACKNOWLEDGED,
  DISPUTED: FUND_STATE.DISPUTED,
} as const satisfies Record<string, Term>

/** PaymentLedger entry as the campus book and the audit read it (bank vs campus record). */
export const LEDGER_STATE = {
  COCOK: {
    label: 'Tercatat bank dan kampus',
    en: 'Recorded by bank and campus',
    code: 'bankAt > 0, campusAt > 0',
    meaning: 'Bank mencatat pembayaran dan kampus membukukannya',
    meaningEn: 'The bank recorded the payment and the campus booked it',
  },
  'TIDAK DICATAT KAMPUS': {
    label: 'Tidak dibukukan kampus',
    en: 'Not booked by the campus',
    code: 'bankAt > 0, campusAt = 0',
    meaning: 'Bank menerima uangnya, kampus tidak membukukannya',
    meaningEn: 'The bank received the money but the campus did not book it',
  },
  'TANPA KONFIRMASI BANK': {
    label: 'Tanpa konfirmasi bank',
    en: 'No bank confirmation',
    code: 'bankAt = 0, campusAt > 0',
    meaning: 'Kampus membukukan pembayaran yang tidak pernah dicatat bank',
    meaningEn: 'The campus booked a payment the bank never recorded',
  },
  'DIHAPUS DARI BUKU KAMPUS': {
    label: 'Dihapus dari buku kampus',
    en: 'Deleted from the campus book',
    code: 'on chain, missing in SIAKAD',
    meaning: 'Tercatat di chain tetapi tidak ada lagi di buku kampus',
    meaningEn: 'Recorded on the ELISE network but no longer in the campus book',
  },
} as const satisfies Record<string, Term>

/** StudentCardRegistry.State of a KTM. */
export const CARD_STATE = {
  TIDAK_ADA: {
    label: 'Tidak tercatat',
    en: 'Not recorded',
    code: 'NONE',
    meaning: 'Tidak ada kartu dengan nomor ini',
    meaningEn: 'No card has this number',
  },
  AKTIF: { label: 'Aktif', en: 'Active', code: 'ACTIVE', meaning: 'Berlaku dan belum dicabut', meaningEn: 'Valid and not revoked' },
  KEDALUWARSA: {
    label: 'Kedaluwarsa',
    en: 'Expired',
    code: 'EXPIRED',
    meaning: 'Masa berlakunya habis',
    meaningEn: 'Its validity period has ended',
  },
  DICABUT: {
    label: 'Dicabut',
    en: 'Revoked',
    code: 'REVOKED',
    meaning: 'Kampus mencabutnya, dengan alasan tercatat',
    meaningEn: 'The campus revoked it, with a recorded reason',
  },
  DIGANTIKAN: {
    label: 'Digantikan',
    en: 'Replaced',
    code: 'REPLACED',
    meaning: 'Ada kartu yang lebih baru',
    meaningEn: 'A newer card exists',
  },
} as const satisfies Record<string, Term>

/** A student's scholarship application (kip-service, per funder); the funder's approval is EducationFund AUTHORIZED. */
export const APPLICATION_STATUS = {
  DIAJUKAN: {
    label: 'Diajukan',
    en: 'Submitted',
    code: 'DIAJUKAN',
    meaning: 'Mahasiswa mengajukan; kampus belum memverifikasi',
    meaningEn: 'The student applied; the campus has not verified it yet',
  },
  DIVERIFIKASI_KAMPUS: {
    label: 'Diverifikasi kampus',
    en: 'Verified by the campus',
    code: 'DIVERIFIKASI_KAMPUS',
    meaning: 'Kampus memastikan mahasiswa aktif dan ada di laporan terverifikasi terbaru; menunggu keputusan pemberi dana',
    meaningEn: 'The campus confirmed the student is active and in the latest verified report; awaiting the funder’s decision',
  },
  DISETUJUI: {
    label: 'Disetujui',
    en: 'Approved',
    code: 'DISETUJUI',
    meaning: 'Pemberi dana menyetujui; tercatat Disetujui (AUTHORIZED) di jaringan ELISE dan masuk batch pencairan',
    meaningEn: 'The funder approved it; recorded as Approved on the ELISE network and added to a disbursement batch',
  },
  DITOLAK: {
    label: 'Ditolak',
    en: 'Rejected',
    code: 'DITOLAK',
    meaning: 'Ditolak kampus atau pemberi dana, dengan alasan tertulis',
    meaningEn: 'Rejected by the campus or the funder, with a written reason',
  },
} as const satisfies Record<string, Term>
export type ApplicationStatusCode = keyof typeof APPLICATION_STATUS

/** The words for a locale: the English or the Indonesian label. */
/**
 * What a public verification result rests on (verifier headline and verify-api `status`/`assurance`). Every proof type
 * (ijazah, KTM, nilai, kwitansi, berkas) is proven with eth_getProof at the consortium block anchored on the public
 * chain; a record written after the last anchor can be proven at a block the pinned QBFT validators signed instead.
 */
export const VERIFICATION_BASIS = {
  MENUNGGU_ANCHOR: {
    label: 'Terverifikasi — menunggu anchor',
    en: 'Verified — awaiting anchor',
    code: 'provisional',
    meaning:
      'Semua pemeriksaan di jaringan ELISE lolos, tetapi catatannya belum terbukti di blok yang di-anchor ke jaringan publik; periksa lagi setelah anchor berikutnya',
    meaningEn:
      'Every check against the ELISE network passed, but the record is not yet proven at the block anchored on the public chain; check again after the next anchor',
  },
  VALIDATOR: {
    label: 'Ditandatangani validator konsorsium',
    en: 'Sealed by the consortium validators',
    code: 'sealed',
    meaning:
      'Catatan yang ditulis setelah anchor terakhir terbukti di blok yang ditandatangani minimal 2/3 validator yang dipatok (mis. 3 dari 4); bukti tambahan, hasilnya tetap menunggu anchor',
    meaningEn:
      'A record written after the last anchor is proven at a block signed by at least 2/3 of the pinned validators (e.g. 3 of 4); extra evidence, the result still awaits the anchor',
  },
  KONSORSIUM: {
    label: 'Diperiksa terhadap jaringan konsorsium',
    en: 'Checked against the consortium chain',
    code: 'consortium',
    meaning:
      'Bukti dari blok yang di-anchor belum tersedia atau belum mencakup catatan ini; hasilnya dibaca dari jaringan konsorsium ELISE saja',
    meaningEn:
      "The anchored block's proof is unavailable or does not cover this record yet; the result is read from the ELISE consortium chain alone",
  },
} as const satisfies Record<string, Term>

export const termLabel = (term: Term, locale: Locale) => (locale === 'en' ? term.en : term.label)
export const termMeaning = (term: Term, locale: Locale) => (locale === 'en' ? term.meaningEn : term.meaning)

/** Label of a report status, or the value itself when it is not one. Indonesian unless a locale is given. */
export const reportStatusLabel = (s: string, locale: Locale = 'id') => {
  const term = (REPORT_STATUS as Record<string, Term>)[s]
  return term ? termLabel(term, locale) : s
}

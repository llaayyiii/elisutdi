// Audit view for the government: every receipt PaymentLedger holds for a program, as the chain sees it, next to what
// the bank knows about it. Pure: the gateway feeds it chain reads and its own rows.
import type { Hex } from 'viem'

/** COCOK: bank and campus both recorded it. TIDAK DICATAT KAMPUS: the bank settled, the campus never booked (hidden).
 * TANPA KONFIRMASI BANK: the campus booked a receipt the bank never settled. */
export type AuditState = 'COCOK' | 'TIDAK DICATAT KAMPUS' | 'TANPA KONFIRMASI BANK'
export type RefundOnChain = 'REFUND_RECORDED' | 'REFUND_CONFIRMED' | 'REFUND_DISPUTED'

export type AuditInput = {
  program: string
  receipt: Hex
  feeType: string
  bankAt: number
  campusAt: number
  /** the bank's own settlement, when this receipt came from the bank */
  bank: { nim: string; semester: number; payer: string | null; amount: number; at: number; kip: boolean; fundId?: Hex | null } | null
  flags: { kind: string; detail: Record<string, unknown> }[]
  refund: { state: RefundOnChain; amount: number | null; requestedAt: string | null } | null
}

export type AuditRow = Omit<AuditInput, 'bank'> & {
  state: AuditState
  /** the student's NIM; null on clean rows, where only `nimMasked` is shown */
  nim: string | null
  nimMasked: string | null
  semester: number | null
  payer: string | null
  amount: number | null
  paidAt: number | null
  kip: boolean
  /** the education fund that paid it (from the payout's memo), for payments by a funder */
  fundId: Hex | null
  /** the same fee for the same student and semester recorded more than once with no refund linked */
  doubleCharged: boolean
  /** recorded by both sides, no flag, no refund: payer identity is redacted */
  clean: boolean
}

export const auditState = (bankAt: number, campusAt: number): AuditState =>
  bankAt > 0 && campusAt > 0 ? 'COCOK' : bankAt > 0 ? 'TIDAK DICATAT KAMPUS' : 'TANPA KONFIRMASI BANK'

/** "2305110002" → "2305••••02". */
export function maskNim(nim: string): string {
  if (nim.length <= 6) return '•'.repeat(nim.length)
  return `${nim.slice(0, 4)}${'•'.repeat(nim.length - 6)}${nim.slice(-2)}`
}

export function auditRows(inputs: AuditInput[]): AuditRow[] {
  const key = (x: AuditInput) => (x.bank ? `${x.program}|${x.bank.nim}|${x.bank.semester}|${x.feeType}` : null)
  const open = new Map<string, number>()
  for (const x of inputs) {
    const k = key(x)
    if (k && !x.refund) open.set(k, (open.get(k) ?? 0) + 1)
  }
  return inputs.map(({ bank, ...x }) => {
    const state = auditState(x.bankAt, x.campusAt)
    const k = key({ ...x, bank })
    const doubleCharged = !!k && !x.refund && (open.get(k) ?? 0) > 1
    const clean = state === 'COCOK' && x.flags.length === 0 && !x.refund && !doubleCharged
    return {
      ...x,
      state,
      nim: bank && !clean ? bank.nim : null,
      nimMasked: bank ? maskNim(bank.nim) : null,
      semester: bank?.semester ?? null,
      payer: bank?.payer ?? null,
      amount: bank?.amount ?? null,
      paidAt: bank?.at ?? null,
      kip: bank?.kip ?? false,
      fundId: bank?.fundId ?? null,
      doubleCharged,
      clean,
    }
  })
}

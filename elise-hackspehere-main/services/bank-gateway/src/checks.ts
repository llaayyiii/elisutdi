// Checks the gateway runs on every settlement before recording it. They only raise flags; the bank's payment is
// never blocked by them.
import type { Hex } from 'viem'

/** Semester code YYYYT (20251 = 2025/2026 odd, 20242 = 2024/2025 even) → the year the academic year starts. */
export const academicYearOf = (semester: number) => Math.floor(semester / 10)

export type FlagKind = 'TARIF_TIDAK_SESUAI' | 'TARIF_BELUM_TERBIT' | 'BAYAR_GANDA'
export type Flag = { kind: FlagKind; detail: Record<string, unknown> }

/** Compare a charged amount with FeeSchedule.current for the same program, year, fee type and golongan. */
export function tariffFlag(
  charged: number,
  current: { found: boolean; amount: bigint; effectiveFrom: bigint },
  key: { academicYear: number; feeType: string; golongan: number },
): Flag | null {
  if (!current.found) return { kind: 'TARIF_BELUM_TERBIT', detail: { ...key, charged } }
  if (BigInt(charged) === current.amount) return null
  return {
    kind: 'TARIF_TIDAK_SESUAI',
    detail: { ...key, charged, tariff: Number(current.amount), effectiveFrom: Number(current.effectiveFrom) },
  }
}

export type PaymentKey = { receipt: Hex; program: string; nim: string; semester: number; feeType: string; payer: string; refunded: boolean }

/**
 * The same fee for the same student and semester paid more than once (by the student and by KIP, or twice by either)
 * and not refunded: every such receipt, the target included. Empty when there is no double charge.
 */
export function doubleCharged(target: PaymentKey, all: PaymentKey[]): PaymentKey[] {
  const same = all.filter(
    p =>
      p.program === target.program && p.nim === target.nim && p.semester === target.semester && p.feeType === target.feeType && !p.refunded,
  )
  if (!same.some(p => p.receipt === target.receipt)) same.push(target)
  return same.length > 1 ? same : []
}

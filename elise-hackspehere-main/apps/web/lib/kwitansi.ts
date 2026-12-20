// Kwitansi of one payment (or its refund) and the proof of receipt of an education fund, built server-side from the
// services' answers. The package carries the fields and salts the chain's hashes are computed from; it only ever
// travels in the verifier link's URL fragment. Server only.

import type { KwitansiPackage } from '@elise/credentials'
import type { Hex } from 'viem'
import { config, type FundService } from './config.ts'
import { getT } from './i18n/server.ts'
import { kwitansiLink } from './links.ts'
import type { PortalUser } from './permissions.ts'
import { gatewayApi, type ReceiptDetail, type StudentDisbursement } from './services.ts'

export type KwitansiKind = 'pembayaran' | 'refund'

/** "KW-20251-3F2A9C1D": semester and the first bytes of the receipt hash, so a printed number points at one receipt. */
export const kwitansiNumber = (semester: number, key: string, prefix = 'KW') => `${prefix}-${semester}-${key.slice(2, 10).toUpperCase()}`

export type KwitansiView =
  | { ok: true; kind: KwitansiKind; detail: ReceiptDetail; pkg: KwitansiPackage | null; link: string | null; number: string }
  | { ok: false; status: number; error: string }

/** The kwitansi of a payment the user may see. `pkg`/`link` are null when the gateway withheld NIM or salts (redacted). */
export async function paymentKwitansi(user: PortalUser, receipt: string, kind: KwitansiKind, name?: string): Promise<KwitansiView> {
  const res = await gatewayApi(user).receipt(receipt)
  if (!res.ok) return res
  const d = res.data
  if (kind === 'refund' && !d.refund) return { ok: false, status: 404, error: (await getT())('documents.kwitansi.noRefund') }
  const payment =
    d.nim && d.ref
      ? {
          program: d.program,
          nim: d.nim,
          semester: d.semester,
          payer: d.payer,
          feeType: d.feeType,
          amount: d.amount,
          paidAt: d.paidAt,
          ref: d.ref as Hex,
        }
      : null
  const named = name ? { name } : {}
  let pkg: KwitansiPackage | null = null
  if (payment && kind === 'pembayaran') pkg = { t: 'kwitansi', v: 1, kind: 'pembayaran', payment, ...named }
  if (payment && kind === 'refund' && d.refund?.ref && d.refund.salt)
    pkg = {
      t: 'kwitansi',
      v: 1,
      kind: 'refund',
      payment,
      refund: { amount: d.refund.amount, at: d.refund.at, ref: d.refund.ref as Hex, salt: d.refund.salt as Hex },
      ...named,
    }
  return {
    ok: true,
    kind,
    detail: d,
    pkg,
    link: pkg ? kwitansiLink(config().verifierUrl, pkg) : null,
    number: kwitansiNumber(
      d.semester,
      kind === 'refund' ? (d.refund?.refundReceipt ?? d.receipt) : d.receipt,
      kind === 'refund' ? 'KR' : 'KW',
    ),
  }
}

/** The proof of receipt of one disbursement (after the student acknowledged or disputed it). */
export function fundProof(d: StudentDisbursement, funder: FundService, name?: string) {
  if (!d.nimSalt) return null
  const pkg: KwitansiPackage = {
    t: 'kwitansi',
    v: 1,
    kind: 'dana',
    fund: {
      fundId: d.fundId as Hex,
      fundName: d.fundName ?? d.fundCode ?? '',
      funder: funder.name,
      semesterId: d.semester,
      nim: d.nim,
      nimSalt: d.nimSalt as Hex,
      amount: d.amount,
      salt: d.salt as Hex,
    },
    ...(name ? { name } : {}),
  }
  return { pkg, link: kwitansiLink(config().verifierUrl, pkg), number: kwitansiNumber(d.semester, d.nimHash, 'BD') }
}

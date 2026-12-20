// Kwitansi (receipt) a student holds and anyone can check: `<verifier url>/kwitansi/#<base64url(JSON)>`.
// The chain holds only salted hashes, never payer data: PaymentLedger keys a payment by receiptHash v2 (program, NIM,
// semester, payer, fee type, amount, time, and the bank's random `ref` as salt), a refund by the refund settlement's
// receipt hash plus a commitment keccak256(abi.encode(amount, salt)), and EducationFund a disbursement by the salted
// NIM hash plus the same kind of commitment. The package carries exactly the fields and salts needed to recompute those
// hashes, so it stays in the URL fragment (never sent to a server) and any altered field simply finds nothing on-chain.

import { amountCommitment, FEE_TYPE, type FeeType, nimHash, type Payer, receiptHash } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import { asObject, decodeJson, encodeJson, isIntIn, type JsonObject } from './base64url.ts'
import type { Locale } from './labels.ts'
import { isHex32 } from './package.ts'
import {
  type Agreement,
  agreement,
  anchoredContradiction,
  anchoredPending,
  anchoredProven,
  type ProofTrail,
  type ProvenAt,
  proofTrail,
  sealedCheck,
} from './proof.ts'

/** The bank's settlement record of a payment, as hashed into the receipt (program by its code). */
export type PaymentFields = {
  program: string
  nim: string
  semester: number
  payer: Payer
  feeType: FeeType
  amount: number
  paidAt: number
  ref: Hex
}

type Common = {
  t: 'kwitansi'
  v: 1
  /** holder's name as printed on the kwitansi; not covered by any hash */
  name?: string
}

export type KwitansiPackage =
  | (Common & { kind: 'pembayaran'; payment: PaymentFields })
  | (Common & { kind: 'refund'; payment: PaymentFields; refund: { amount: number; at: number; ref: Hex; salt: Hex } })
  | (Common & {
      kind: 'dana'
      fund: {
        fundId: Hex
        /** checked against the fund's name hash on-chain */
        fundName: string
        /** who runs the fund, as printed; not covered by a hash */
        funder?: string
        semesterId: number
        nim: string
        nimSalt: Hex
        amount: number
        salt: Hex
      }
    })

export const programIdOfCode = (code: string): Hex => keccak256(toHex(code))

export const paymentReceipt = (p: PaymentFields): Hex => receiptHash({ ...p, programId: programIdOfCode(p.program) })

/** The refund settlement is the original payment's record with the refunded amount, its own time and its own ref. */
export const refundReceiptOf = (p: PaymentFields, r: { amount: number; at: number; ref: Hex }): Hex =>
  paymentReceipt({ ...p, amount: r.amount, paidAt: r.at, ref: r.ref })

export const encodeKwitansi = (p: KwitansiPackage) => encodeJson(p)

const PAYERS: readonly string[] = ['MAHASISWA', 'KIP']
const str = (v: unknown, max = 100) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const amount = (v: unknown) => isIntIn(v, 0, 1e15)
const time = (v: unknown) => isIntIn(v, 1, 2 ** 40)

function isPayment(v: unknown): v is PaymentFields {
  const p = asObject(v)
  return (
    str(p.program) &&
    str(p.nim, 40) &&
    isIntIn(p.semester, 1, 0xffffffff) &&
    PAYERS.includes(p.payer as string) &&
    typeof p.feeType === 'string' &&
    p.feeType in FEE_TYPE &&
    amount(p.amount) &&
    time(p.paidAt) &&
    isHex32(p.ref)
  )
}

/** Accepts the bare fragment or a full link. Throws on anything that is not a complete kwitansi. */
export function decodeKwitansi(input: string): KwitansiPackage {
  let raw: unknown
  try {
    raw = decodeJson(input)
  } catch {
    throw new Error('Bukan kwitansi ELISE, atau terpotong saat disalin')
  }
  const p = asObject(raw)
  if (p.t !== 'kwitansi') throw new Error('Bukan kwitansi ELISE')
  if (p.v !== 1) throw new Error(`Versi kwitansi tidak dikenal: ${String(p.v)}`)
  if (p.name !== undefined && !str(p.name, 200)) throw new Error('Kwitansi tidak lengkap')
  const r: JsonObject = asObject(p.refund)
  const f: JsonObject = asObject(p.fund)
  const ok =
    p.kind === 'pembayaran'
      ? isPayment(p.payment)
      : p.kind === 'refund'
        ? isPayment(p.payment) && amount(r.amount) && time(r.at) && isHex32(r.ref) && isHex32(r.salt)
        : p.kind === 'dana'
          ? isHex32(f.fundId) &&
            str(f.fundName, 200) &&
            (f.funder === undefined || str(f.funder, 200)) &&
            isIntIn(f.semesterId, 1, 0xffffffff) &&
            str(f.nim, 40) &&
            isHex32(f.nimSalt) &&
            amount(f.amount) &&
            isHex32(f.salt)
          : false
  if (!ok) throw new Error('Kwitansi tidak lengkap')
  return raw as KwitansiPackage
}

// ---- chain reads and the decision ----

export const REFUND_STATES = ['NONE', 'REFUND_RECORDED', 'REFUND_CONFIRMED', 'REFUND_DISPUTED'] as const
export const FUND_STATES = ['NONE', 'AUTHORIZED', 'SETTLED', 'ACKNOWLEDGED', 'DISPUTED', 'CANCELLED'] as const

/** PaymentLedger.entry + refund for the recomputed receipt (payment and refund kwitansi). */
export type LedgerReads = {
  entry: { programId: Hex; feeType: number; bankAt: number; campusAt: number }
  refund: { state: number; refundReceipt: Hex; amountHash: Hex; receivedHash: Hex; recordedAt: number; confirmedAt: number }
}
/** EducationFund.disbursement for the recomputed NIM hash, and the fund's name hash (dana kwitansi). */
export type FundReads = {
  disbursement: {
    state: number
    programId: Hex
    amountHash: Hex
    receivedHash: Hex
    settledAt: number
    acknowledgedAt: number
  }
  nameHash: Hex
}
/** The same PaymentLedger or EducationFund storage proven at a trusted block (@elise/stateproof proveLedger / proveDisbursement). */
export type ProvenKwitansiRead = ProvenAt<LedgerReads> | ProvenAt<FundReads>

export type KwitansiReads = (LedgerReads | FundReads) & {
  /** optional: proven at the latest block anchored on the public chain; without it the `anchored` check is left out */
  anchored?: ProvenKwitansiRead
  /** optional: proven at the latest validator-sealed block, for a record the anchored block does not cover yet */
  sealed?: ProvenKwitansiRead
}

export type KwitansiCheckId = 'bank' | 'campus' | 'feeType' | 'refund' | 'fund' | 'amount' | 'received' | 'anchored' | 'sealed'
/** `detail` is plain language for the page; `tech` names the contract reads and hashes behind it ("Rincian teknis"). */
export type KwitansiCheck = { id: KwitansiCheckId; status: 'ok' | 'warn' | 'fail'; detail: string; at?: number; tech?: string }

/**
 * - `valid`: everything on the kwitansi is on-chain and complete (paid and booked; refund or fund confirmed as committed)
 * - `unbooked`: the bank recorded the payment but the campus never booked it (the hidden-payment signal)
 * - `pending`: genuine, waiting for the student's confirmation (refund recorded, fund settled)
 * - `disputed`: genuine, and the student confirmed a different amount than was committed
 * - `unknown`: nothing on-chain matches: a field was altered, or it is not an ELISE kwitansi
 * - `invalid`: the record proven at the anchored block contradicts the consortium RPC's answer
 */
export type KwitansiOutcome = 'valid' | 'unbooked' | 'pending' | 'disputed' | 'unknown' | 'invalid'
export type KwitansiVerification = {
  outcome: KwitansiOutcome
  genuine: boolean
  /**
   * `valid`, but the record is not proven at the block anchored on the public chain (no proof, proof unavailable, or
   * written after the last anchor): "Terverifikasi — menunggu anchor". Always false for any other outcome.
   */
  provisional: boolean
  key: Hex
  checks: KwitansiCheck[]
  trail: ProofTrail
}

type Decision = Omit<KwitansiVerification, 'provisional' | 'trail'>

/** Refund and fund states only move forward: RECORDED → CONFIRMED | DISPUTED; AUTHORIZED → SETTLED → ACKNOWLEDGED | DISPUTED, or → CANCELLED. */
const FORWARD: Record<string, Record<number, number[]>> = {
  refund: { 1: [2, 3] },
  fund: { 1: [2, 3, 4, 5], 2: [3, 4] },
}

/** A record proven at a block against the live one: write-once fields must match, states may only have moved forward. */
function kwitansiAgreement(pkg: KwitansiPackage, proven: LedgerReads | FundReads, live: LedgerReads | FundReads): Agreement {
  const worst = (xs: Agreement[]): Agreement => (xs.includes('differs') ? 'differs' : xs.includes('behind') ? 'behind' : 'match')
  const forward = (table: Record<number, number[]>) => (field: string, p: unknown, l: unknown) =>
    field === 'state' ? (table[p as number] ?? []).includes(l as number) : false
  if (pkg.kind === 'dana') {
    const [p, l] = [proven as FundReads, live as FundReads]
    return worst([
      agreement(p.disbursement, l.disbursement, forward(FORWARD.fund as Record<number, number[]>)),
      agreement({ nameHash: p.nameHash }, { nameHash: l.nameHash }),
    ])
  }
  const [p, l] = [proven as LedgerReads, live as LedgerReads]
  return worst([agreement(p.entry, l.entry), agreement(p.refund, l.refund, forward(FORWARD.refund as Record<number, number[]>))])
}

/**
 * The decision over the live reads, then the anchored proof: the same decision over the record as the anchored block
 * holds it. `detail` is in `locale` (Indonesian unless given); `tech` stays as it is.
 */
export function verifyKwitansi(pkg: KwitansiPackage, reads: KwitansiReads, locale: Locale = 'id'): KwitansiVerification {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const live = decide(pkg, reads, locale)
  const checks = [...live.checks]
  const add = (id: KwitansiCheckId, c: { status: KwitansiCheck['status']; detail: string; tech?: string }) =>
    checks.push({ id, status: c.status, detail: c.detail, ...(c.tech ? { tech: c.tech } : {}) })
  let outcome = live.outcome
  let genuine = live.genuine
  let anchoredOk = false

  const a = reads.anchored
  if (a?.state === 'unavailable') {
    if (live.outcome !== 'unknown') add('anchored', anchoredPending(a, locale))
  } else if (a) {
    const where = pkg.kind === 'dana' ? 'EducationFund.disbursements + funds' : 'PaymentLedger.entries + refunds'
    const tech = `${where} dibuktikan dengan eth_getProof di blok konsorsium #${a.blockNumber}, yang hash-nya tercatat di AnchorRegistry chain publik`
    if (kwitansiAgreement(pkg, a, reads) === 'differs') {
      add('anchored', anchoredContradiction(a.blockNumber, tech, locale))
      outcome = 'invalid'
      genuine = false
    } else if (live.outcome !== 'unknown') {
      if (decide(pkg, a, locale).outcome === live.outcome) {
        add('anchored', anchoredProven(a.blockNumber, tech, locale))
        anchoredOk = true
      } else
        add(
          'anchored',
          decide(pkg, a, locale).outcome === 'unknown'
            ? {
                status: 'warn',
                detail: L(
                  `Tercatat setelah anchor terakhir (blok ${a.blockNumber}); periksa lagi setelah anchor berikutnya`,
                  `Recorded after the latest anchor (block ${a.blockNumber}); check again after the next anchor`,
                ),
              }
            : anchoredPending(a, locale),
        )
    }
  }
  const s = reads.sealed
  const holds = s?.state === 'proven' && kwitansiAgreement(pkg, s, reads) !== 'differs' && decide(pkg, s, locale).outcome === live.outcome
  const seal = sealedCheck(a, anchoredOk, s, holds, locale)
  if (seal) add('sealed', seal)

  return { outcome, genuine, provisional: outcome === 'valid' && !anchoredOk, key: live.key, checks, trail: proofTrail(a, s, holds) }
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const ZERO = /^0x0{64}$/

/** The on-chain key the kwitansi recomputes: the receipt hash, or the salted NIM hash for a fund. */
export const kwitansiKey = (pkg: KwitansiPackage): Hex =>
  pkg.kind === 'dana' ? nimHash(pkg.fund.nim, pkg.fund.nimSalt) : paymentReceipt(pkg.payment)

function decide(pkg: KwitansiPackage, reads: LedgerReads | FundReads, locale: Locale): Decision {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const key = kwitansiKey(pkg)
  const checks: KwitansiCheck[] = []
  const add = (id: KwitansiCheckId, status: KwitansiCheck['status'], detail: string, at?: number, tech?: string) =>
    checks.push({ id, status, detail, ...(at ? { at } : {}), ...(tech ? { tech } : {}) })

  if (pkg.kind === 'dana') {
    const { disbursement: d, nameHash } = reads as FundReads
    const state = FUND_STATES[d.state] ?? 'NONE'
    if (state === 'NONE') {
      add(
        'fund',
        'fail',
        L(
          'Tidak ada pencairan dana untuk mahasiswa dan semester ini: data bukti diubah, atau bukan bukti ELISE',
          'No disbursement exists for this student and semester: the proof was altered, or it is not an ELISE proof',
        ),
        undefined,
        `EducationFund.disbursement(${pkg.fund.fundId}, …) kosong`,
      )
      return { outcome: 'unknown', genuine: false, key, checks }
    }
    const fundTech = `EducationFund: nameHash ${nameHash}`
    if (eq(keccak256(toHex(pkg.fund.fundName.trim())), nameHash))
      add(
        'fund',
        'ok',
        L(`Dana "${pkg.fund.fundName}" tercatat di jaringan ELISE`, `The fund "${pkg.fund.fundName}" is recorded on the ELISE network`),
        undefined,
        fundTech,
      )
    else
      add(
        'fund',
        'fail',
        L(
          'Nama dana di bukti ini tidak sama dengan yang tercatat di jaringan ELISE',
          'The fund name on this proof is not the one recorded on the ELISE network',
        ),
        undefined,
        fundTech,
      )
    const committed = eq(amountCommitment(pkg.fund.amount, pkg.fund.salt), d.amountHash)
    const amountTech = `Komitmen jumlah (amountHash) ${d.amountHash}`
    if (committed)
      add(
        'amount',
        'ok',
        L('Jumlah dana sama dengan yang dijanjikan pemberi dana', 'The amount matches what the funder promised'),
        undefined,
        amountTech,
      )
    else
      add(
        'amount',
        'fail',
        L(
          'Jumlah dana di bukti ini tidak sama dengan yang dijanjikan pemberi dana',
          'The amount on this proof is not what the funder promised',
        ),
        undefined,
        amountTech,
      )
    const stateTech = `EducationFund.disbursement: ${state}`
    if (state === 'CANCELLED')
      add(
        'received',
        'fail',
        L('Pencairan ini dibatalkan pemberi dana sebelum dibayar', 'The funder cancelled this disbursement before it was paid'),
        undefined,
        stateTech,
      )
    else if (state === 'AUTHORIZED')
      add(
        'received',
        'warn',
        L('Disetujui pemberi dana, belum dibayar bank', 'Approved by the funder, not yet paid by the bank'),
        undefined,
        stateTech,
      )
    else if (state === 'SETTLED')
      add(
        'received',
        'warn',
        L(
          'Dibayar bank, menunggu konfirmasi: penerima belum menandatangani jumlah yang diterima',
          'Paid by the bank, awaiting confirmation: the recipient has not confirmed the amount received yet',
        ),
        d.settledAt,
        stateTech,
      )
    else if (state === 'ACKNOWLEDGED')
      add(
        'received',
        'ok',
        L(
          'Diterima utuh: penerima menandatangani jumlah yang sama dengan yang dijanjikan',
          'Received in full: the recipient confirmed the same amount that was promised',
        ),
        d.acknowledgedAt,
        stateTech,
      )
    else
      add(
        'received',
        'warn',
        L(
          'Diterima kurang: penerima menandatangani jumlah yang berbeda dari yang dijanjikan',
          'Received short: the recipient confirmed a different amount than was promised',
        ),
        d.acknowledgedAt,
        stateTech,
      )
    const sound = checks.every(c => c.status !== 'fail')
    const outcome: KwitansiOutcome = !sound ? 'unknown' : state === 'ACKNOWLEDGED' ? 'valid' : state === 'DISPUTED' ? 'disputed' : 'pending'
    return { outcome, genuine: sound, key, checks }
  }

  const { entry: e, refund: f } = reads as LedgerReads
  if (e.bankAt === 0 && e.campusAt === 0) {
    add(
      'bank',
      'fail',
      L(
        'Pembayaran ini tidak tercatat di jaringan ELISE: ada data kwitansi yang diubah, atau bukan kwitansi ELISE',
        'This payment is not recorded on the ELISE network: some receipt data was altered, or it is not an ELISE receipt',
      ),
      undefined,
      `PaymentLedger.entry(${key}) kosong`,
    )
    return { outcome: 'unknown', genuine: false, key, checks }
  }
  const ledgerTech = `PaymentLedger.entry(${key}): bankAt ${e.bankAt}, campusAt ${e.campusAt}, feeType ${e.feeType}`
  if (e.bankAt > 0)
    add(
      'bank',
      'ok',
      L(
        'Dibayar: bank mitra mencatat pembayaran ini di jaringan ELISE',
        'Paid: the partner bank recorded this payment on the ELISE network',
      ),
      e.bankAt,
      ledgerTech,
    )
  else
    add(
      'bank',
      'fail',
      L(
        'Bank tidak pernah mencatat pembayaran ini; hanya kampus yang membukukannya',
        'The bank never recorded this payment; only the campus booked it',
      ),
      undefined,
      ledgerTech,
    )
  if (e.feeType === FEE_TYPE[pkg.payment.feeType])
    add('feeType', 'ok', L('Jenis biaya sama dengan yang tercatat', 'The fee type matches the record'))
  else
    add('feeType', 'fail', L('Jenis biaya di kwitansi berbeda dari yang tercatat', 'The fee type on the receipt differs from the record'))
  const refundState = REFUND_STATES[f.state] ?? 'NONE'
  const refundTech = `PaymentLedger.refund: ${refundState}`
  if (e.campusAt === 0 && refundState !== 'NONE')
    add(
      'campus',
      'ok',
      L(
        'Tidak dibukukan kampus karena pembayaran ini dikembalikan lewat refund',
        'Not booked by the campus because this payment was returned as a refund',
      ),
    )
  else if (e.campusAt > 0)
    add('campus', 'ok', L('Dibukukan kampus dengan kuncinya sendiri', 'Booked by the campus with its own key'), e.campusAt)
  else
    add(
      'campus',
      'warn',
      L(
        'Belum dibukukan kampus: bank sudah menerima uangnya, tetapi kampus tidak mencatatnya. Ini tanda pembayaran yang disembunyikan; laporkan ke prodi atau LLDIKTI',
        'Not booked by the campus: the bank received the money, but the campus did not record it. This is a sign of a hidden payment; report it to the study programme or LLDIKTI',
      ),
    )

  if (pkg.kind === 'refund') {
    if (refundState === 'NONE')
      add('refund', 'fail', L('Tidak ada refund yang tercatat untuk pembayaran ini', 'No refund is recorded for this payment'))
    else {
      const sameReceipt = eq(refundReceiptOf(pkg.payment, pkg.refund), f.refundReceipt)
      const sameAmount = eq(amountCommitment(pkg.refund.amount, pkg.refund.salt), f.amountHash)
      if (!sameReceipt || !sameAmount)
        add(
          'refund',
          'fail',
          L(
            'Data refund di kwitansi ini tidak sama dengan yang dicatat bank',
            'The refund data on this receipt is not what the bank recorded',
          ),
          undefined,
          `PaymentLedger.refund: ${refundState}`,
        )
      else if (refundState === 'REFUND_CONFIRMED')
        add(
          'refund',
          'ok',
          L(
            'Refund diterima utuh: penerima menandatangani jumlah yang sama',
            'Refund received in full: the recipient confirmed the same amount',
          ),
          f.confirmedAt,
          refundTech,
        )
      else if (refundState === 'REFUND_DISPUTED')
        add(
          'refund',
          'warn',
          L(
            'Diterima kurang: penerima menandatangani jumlah refund yang berbeda dari yang dicatat bank',
            'Received short: the recipient confirmed a different refund amount than the bank recorded',
          ),
          f.confirmedAt,
          refundTech,
        )
      else
        add(
          'refund',
          'warn',
          L(
            'Refund dicatat bank, menunggu konfirmasi: penerima belum menandatangani jumlah yang diterima',
            'Refund recorded by the bank, awaiting confirmation: the recipient has not confirmed the amount received yet',
          ),
          f.recordedAt,
          refundTech,
        )
    }
  } else if (refundState !== 'NONE') {
    const text = {
      REFUND_RECORDED: L(
        'Pembayaran ini direfund; menunggu konfirmasi penerima',
        "This payment was refunded; awaiting the recipient's confirmation",
      ),
      REFUND_CONFIRMED: L('Pembayaran ini sudah direfund dan diterima utuh', 'This payment was refunded and received in full'),
      REFUND_DISPUTED: L(
        'Pembayaran ini direfund, tetapi diterima kurang menurut penerima',
        'This payment was refunded, but the recipient says it arrived short',
      ),
    }[refundState]
    add('refund', refundState === 'REFUND_DISPUTED' ? 'warn' : 'ok', text, Number(f.confirmedAt || f.recordedAt) || undefined, refundTech)
  }

  const sound = checks.every(c => c.status !== 'fail')
  const refundCheck = checks.find(c => c.id === 'refund')
  const outcome: KwitansiOutcome = !sound
    ? 'unknown'
    : e.campusAt === 0 && refundState === 'NONE'
      ? 'unbooked'
      : pkg.kind === 'refund' && refundState === 'REFUND_DISPUTED'
        ? 'disputed'
        : pkg.kind === 'refund' && refundCheck?.status === 'warn'
          ? 'pending'
          : 'valid'
  return { outcome, genuine: sound && !ZERO.test(key), key, checks }
}

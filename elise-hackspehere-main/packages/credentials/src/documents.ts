// Document check for a verifier holding only the file: its SHA-256, computed locally, looked up with
// DocumentRegistry.recordsOf. Every program that ever recorded the same hash is returned, so a file claimed by
// more than one program is visible instead of silently attributed to the first one.
import { type Hex, toHex } from 'viem'
import type { Locale } from './labels.ts'
import {
  type Agreement,
  agreement,
  anchoredContradiction,
  anchoredPending,
  anchoredProven,
  type ProofCheck,
  type ProofTrail,
  type ProvenAt,
  proofTrail,
  sealedCheck,
} from './proof.ts'

/** DocumentRegistry kind constants. */
export const DOCUMENT_KINDS: Record<number, string> = {
  1: 'Bukti revisi nilai',
  2: 'SK yudisium',
  3: 'Ijazah lama (pra-digital)',
  4: 'Dokumen nilai (KHS / transkrip)',
  5: 'Dokumen lain',
}

export const DOCUMENT_KINDS_EN: Record<number, string> = {
  1: 'Grade revision evidence',
  2: 'Graduation decree (SK yudisium)',
  3: 'Pre-digital diploma',
  4: 'Grade document (KHS / transcript)',
  5: 'Other document',
}

/** The kind's name in `locale` (Indonesian unless given). */
export const documentKindLabel = (kind: number, locale: Locale = 'id') =>
  locale === 'en' ? (DOCUMENT_KINDS_EN[kind] ?? `Unknown kind (${kind})`) : (DOCUMENT_KINDS[kind] ?? `Jenis tidak dikenal (${kind})`)

/** SHA-256 of the file bytes with WebCrypto (browsers in a secure context, Node ≥ 20). Nothing leaves the device. */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<Hex> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto tidak tersedia (halaman harus dibuka lewat HTTPS)')
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  return toHex(new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)))
}

/** One program's record of a hash (DocumentRegistry.Document, `recordedAt` in unix seconds). */
export type DocumentRecord = { programId: Hex; kind: number; issuer: Hex; recordedAt: number; ref: Hex; revoked: boolean; reasonHash: Hex }

/**
 * - `valid`: at least one program recorded it and has not revoked it
 * - `revoked`: recorded, but every record is revoked
 * - `notFound`: no program recorded this exact file
 * - `invalid`: the records proven at the anchored block contradict the consortium RPC's answer
 */
export type DocumentOutcome = 'valid' | 'revoked' | 'notFound' | 'invalid'

/** DocumentRegistry.recordsOf(sha256) proven at a trusted block (@elise/stateproof proveDocuments), in claimant order. */
export type ProvenDocumentsRead = ProvenAt<{ records: DocumentRecord[] }>

export type DocumentAssessment = {
  outcome: DocumentOutcome
  /** oldest first; `proven`: this record (and its revocation state) is proven at the anchored block */
  records: (DocumentRecord & { kindLabel: string; proven: boolean })[]
  active: number
  /** more than one program recorded the same file: the verifier should ask which one actually issued it */
  multipleClaims: boolean
  /** `valid`, but not proven at the block anchored on the public chain: "Terverifikasi — menunggu anchor" */
  provisional: boolean
  /** null when no anchored proof was given, or nothing was recorded */
  anchored: ProofCheck | null
  sealed: ProofCheck | null
  trail: ProofTrail
}

const outcomeOf = (records: DocumentRecord[]): Exclude<DocumentOutcome, 'invalid'> =>
  records.length === 0 ? 'notFound' : records.some(r => !r.revoked) ? 'valid' : 'revoked'

/** Records are only appended and only ever revoked: the proven list must be a prefix of the live one, in claimant order. */
function documentsAgreement(proven: DocumentRecord[], live: DocumentRecord[]): Agreement {
  if (proven.length > live.length) return 'differs'
  const each = proven.map((p, i) => agreement(p, live[i] as DocumentRecord))
  if (each.includes('differs')) return 'differs'
  return proven.length < live.length || each.includes('behind') ? 'behind' : 'match'
}

/**
 * Decides on the records the consortium RPC returned (in claimant order, as recordsOf gives them), then checks them
 * against the same records proven at the anchored block (and, for records written after it, at the latest
 * validator-sealed block) when given.
 */
export function assessDocument(
  records: DocumentRecord[],
  locale: Locale = 'id',
  proofs: { anchored?: ProvenDocumentsRead; sealed?: ProvenDocumentsRead } = {},
): DocumentAssessment {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const a = proofs.anchored
  const live = outcomeOf(records)
  let outcome: DocumentOutcome = live
  let anchored: ProofCheck | null = null
  let anchoredOk = false
  let provenCount = 0
  if (a?.state === 'unavailable') {
    if (live !== 'notFound') anchored = anchoredPending(a, locale)
  } else if (a) {
    const tech = `DocumentRegistry (claimants + documents) dibuktikan dengan eth_getProof di blok konsorsium #${a.blockNumber}, yang hash-nya tercatat di AnchorRegistry chain publik`
    if (documentsAgreement(a.records, records) === 'differs') {
      anchored = anchoredContradiction(a.blockNumber, tech, locale)
      outcome = 'invalid'
    } else if (live !== 'notFound') {
      provenCount = a.records.length
      if (outcomeOf(a.records) === live) {
        anchored = anchoredProven(a.blockNumber, tech, locale)
        anchoredOk = true
      } else
        anchored =
          a.records.length === 0
            ? {
                status: 'warn',
                detail: L(
                  `Dicatat setelah anchor terakhir (blok ${a.blockNumber}); periksa lagi setelah anchor berikutnya`,
                  `Recorded after the latest anchor (block ${a.blockNumber}); check again after the next anchor`,
                ),
              }
            : anchoredPending(a, locale)
    }
  }
  const s = proofs.sealed
  const holds = s?.state === 'proven' && documentsAgreement(s.records, records) !== 'differs' && outcomeOf(s.records) === live
  const sealed = live === 'notFound' ? null : sealedCheck(a, anchoredOk, s, holds, locale)

  const proven = (r: DocumentRecord, i: number) =>
    a?.state === 'proven' && outcome !== 'invalid' && i < provenCount && a.records[i]?.revoked === r.revoked
  const rows = records
    .map((r, i) => ({ ...r, kindLabel: documentKindLabel(r.kind, locale), proven: proven(r, i) }))
    .sort((x, y) => x.recordedAt - y.recordedAt)
  const programs = new Set(rows.map(r => r.programId.toLowerCase()))
  return {
    outcome,
    records: rows,
    active: rows.filter(r => !r.revoked).length,
    multipleClaims: programs.size > 1,
    provisional: outcome === 'valid' && !anchoredOk,
    anchored,
    sealed,
    trail: proofTrail(a, s, holds),
  }
}

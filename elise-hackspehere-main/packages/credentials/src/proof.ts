// What a public verification result rests on, shared by every proof type (diploma, KTM, grade, receipt, document).
//
// The consortium RPC answers every live read, but it is not trusted. @elise/stateproof proves the record's storage at
//   - the latest consortium block anchored on the public chain (`anchored`): final; a pass there is "Terverifikasi"
//   - the latest block sealed by a quorum of the pinned QBFT validators (`sealed`): evidence for a record written after
//     the last anchor, but not final; the result stays "Terverifikasi — menunggu anchor"
// The shapes here mirror @elise/stateproof structurally, so this package does not depend on it.
import type { Hex } from 'viem'
import type { Locale } from './labels.ts'

/** Seal check of a consortium block (@elise/stateproof verifyQbftSeals). */
type Sealers = { signers: { address: Hex; name: string }[]; total: number; quorum: number }
export type SealSummary =
  | ({ state: 'sealed' } & Sealers)
  | ({ state: 'insufficient' } & Sealers)
  | { state: 'notApplicable'; reason: string }
  | { state: 'unpinned'; reason: string }

/** The block a record was proven at. */
export type ProofBlock = { basis?: 'anchored' | 'sealed'; blockNumber: bigint; seal?: SealSummary }

export type Unavailable = { state: 'unavailable'; reason: string; seal?: SealSummary }

/** A record `R` proven at a trusted block, or why it could not be. */
export type ProvenAt<R> = ({ state: 'proven' } & ProofBlock & R) | Unavailable

/**
 * A record proven at a block, against the consortium RPC's live answer:
 * - `match`: the same
 * - `behind`: older but consistent (written or changed after that block, e.g. after the last anchor)
 * - `differs`: contradicts it (something the chain never undoes is missing or different): the RPC lied
 */
export type Agreement = 'match' | 'behind' | 'differs'

export type ProofCheck = { status: 'ok' | 'warn' | 'fail'; detail: string; tech?: string }

/** The proofs behind a result, for the "How this was checked" list and verify-api. */
export type ProofTrail = {
  anchored: ({ state: 'proven' } & ProofBlock) | Unavailable | null
  /** only tried when the anchored proof does not cover the record */
  sealed: ({ state: 'proven'; holds: boolean } & ProofBlock) | Unavailable | null
}

const pick = (p: ProvenAt<object> | undefined) => {
  if (!p) return null
  if (p.state === 'unavailable') return { state: 'unavailable' as const, reason: p.reason, ...(p.seal ? { seal: p.seal } : {}) }
  return { state: 'proven' as const, basis: p.basis, blockNumber: p.blockNumber, ...(p.seal ? { seal: p.seal } : {}) }
}

export function proofTrail(anchored: ProvenAt<object> | undefined, sealed: ProvenAt<object> | undefined, holds: boolean): ProofTrail {
  const s = pick(sealed)
  return { anchored: pick(anchored), sealed: s?.state === 'proven' ? { ...s, holds } : s }
}

/** "Kemdikti, LLDIKTI and PTS" / "Kemdikti, LLDIKTI dan PTS". */
export function namesList(names: string[], locale: Locale): string {
  if (names.length <= 1) return names.join('')
  const and = locale === 'en' ? 'and' : 'dan'
  return `${names.slice(0, -1).join(', ')} ${and} ${names.at(-1)}`
}

/** One line about a block's seals, in `locale`. */
export function sealText(seal: SealSummary | undefined, locale: Locale): string {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  if (!seal || seal.state === 'unpinned')
    return L(
      'Tanda tangan validator tidak diperiksa: tidak ada daftar validator yang dipatok',
      'Validator seals not checked: no pinned validator set',
    )
  if (seal.state === 'notApplicable')
    return L('Pemeriksaan tanda tangan validator tidak berlaku (chain pengembangan)', 'Seal check not applicable (development chain)')
  const names = namesList(
    seal.signers.map(s => s.name),
    locale,
  )
  const n = { count: seal.signers.length, total: seal.total }
  return seal.state === 'sealed'
    ? L(
        `Ditandatangani ${n.count} dari ${n.total} validator konsorsium (${names})`,
        `Sealed by ${n.count} of ${n.total} consortium validators (${names})`,
      )
    : L(
        `Hanya ditandatangani ${n.count} dari ${n.total} validator yang dipatok; butuh ${seal.quorum}`,
        `Sealed by only ${n.count} of ${n.total} pinned validators; ${seal.quorum} are needed`,
      )
}

/**
 * The `sealed` check:
 * - for a record the anchored block does not cover yet, whether it holds at the latest block a quorum of the pinned
 *   validators sealed (evidence, never final: the result stays provisional)
 * - for a record proven at the anchored block, a warning when that block is not sealed by a quorum of the pinned set
 */
export function sealedCheck(
  anchored: ProvenAt<object> | undefined,
  anchoredOk: boolean,
  sealed: ProvenAt<object> | undefined,
  holds: boolean,
  locale: Locale,
): ProofCheck | null {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  if (anchoredOk) {
    if (anchored?.state === 'proven' && anchored.seal?.state === 'insufficient')
      return {
        status: 'warn',
        detail: L(
          `Blok yang di-anchor (#${anchored.blockNumber}): ${sealText(anchored.seal, 'id').toLowerCase()}`,
          `The anchored block (#${anchored.blockNumber}): ${sealText(anchored.seal, 'en').toLowerCase()}`,
        ),
      }
    return null
  }
  if (!sealed) return null
  if (sealed.state === 'unavailable')
    return {
      status: 'warn',
      detail:
        sealed.seal?.state === 'notApplicable'
          ? sealText(sealed.seal, locale)
          : L(
              `Belum bisa diperiksa di blok terbaru yang ditandatangani validator: ${sealed.reason}`,
              `Could not be checked at the latest validator-sealed block: ${sealed.reason}`,
            ),
      tech: sealed.reason,
    }
  if (!holds)
    return {
      status: 'warn',
      detail: L(
        `Di blok #${sealed.blockNumber} yang ditandatangani validator, catatan ini belum sama dengan jawaban jaringan ELISE`,
        `At validator-sealed block #${sealed.blockNumber}, this record is not yet the same as the ELISE network's answer`,
      ),
    }
  return {
    status: 'ok',
    detail: L(
      `${sealText(sealed.seal, 'id')} di blok #${sealed.blockNumber}; menunggu anchor ke jaringan publik`,
      `${sealText(sealed.seal, 'en')} at block #${sealed.blockNumber}; awaiting the public anchor`,
    ),
    tech: `eth_getProof di blok #${sealed.blockNumber}, header dengan commit seal QBFT dari validator yang dipatok`,
  }
}

/** The `anchored` check when the proof is missing or the record is newer than the anchored block. */
export function anchoredPending(a: ProvenAt<object>, locale: Locale): ProofCheck {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  if (a.state === 'unavailable')
    return {
      status: 'warn',
      detail: L(
        `Bukti dari blok yang di-anchor tidak tersedia: ${a.reason}`,
        `The proof from the anchored block is not available: ${a.reason}`,
      ),
      tech: a.reason,
    }
  return {
    status: 'warn',
    detail: L(
      `Belum tercakup anchor terakhir (blok ${a.blockNumber}); periksa lagi setelah anchor berikutnya`,
      `Not yet covered by the latest anchor (block ${a.blockNumber}); check again after the next anchor`,
    ),
  }
}

/** The `anchored` check when the anchored block contradicts the consortium RPC. */
export function anchoredContradiction(blockNumber: bigint, what: string, locale: Locale): ProofCheck {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  return {
    status: 'fail',
    detail: L(
      `Storage di blok yang di-anchor (${blockNumber}) berbeda dari jawaban RPC konsorsium. Jangan percayai hasil ini`,
      `Storage at the anchored block (${blockNumber}) differs from the consortium RPC's answer. Do not trust this result`,
    ),
    tech: what,
  }
}

/** The `anchored` check when the record is proven at the anchored block. */
export function anchoredProven(blockNumber: bigint, tech: string, locale: Locale): ProofCheck {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  return {
    status: 'ok',
    detail: L(
      `Terbukti di blok konsorsium ${blockNumber} yang hash-nya tercatat di chain publik`,
      `Proven at consortium block ${blockNumber}, whose hash is recorded on the public chain`,
    ),
    tech,
  }
}

const ZERO = /^0x0*$/
export const isZero = (h: Hex | string) => ZERO.test(h)
export const sameHex = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Field-by-field agreement of a record proven at a block with the live one. A zero proven field that is set live is
 * `behind` (written later); a set field that differs is `differs`, unless `progressed(field, proven, live)` allows the
 * change (a state machine moving forward).
 */
export function agreement<T extends Record<string, unknown>>(
  proven: T,
  live: T,
  progressed: (field: string, proven: unknown, live: unknown) => boolean = () => false,
): Agreement {
  let result: Agreement = 'match'
  for (const k of Object.keys(live)) {
    const p = proven[k]
    const l = live[k]
    const same = typeof p === 'string' && typeof l === 'string' ? sameHex(p, l) : p === l
    if (same) continue
    const zero = p === 0 || p === false || p === 0n || (typeof p === 'string' && isZero(p))
    if (zero || progressed(k, p, l)) result = 'behind'
    else return 'differs'
  }
  return result
}

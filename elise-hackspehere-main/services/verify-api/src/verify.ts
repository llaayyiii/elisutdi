// The same decisions the public verifier makes in a browser, made here for HR systems: decode the package, read the
// consortium chain, prove the record (diploma, KTM, grade report, payment / refund / fund disbursement) against the
// block anchored on the public chain (@elise/stateproof) and, for a record written after the last anchor, against the
// latest block a quorum of the pinned QBFT validators signed; then let @elise/credentials decide. The result carries
// the outcome, every check, the proofs behind it, and only the claims the proof covers.
import { type ConsortiumDeployment, connect, type PinnedValidator, type PublicDeployment, programIdOf } from '@elise/chain'
import {
  addressOfDid,
  CARD_STATE,
  type CardPackage,
  type CardVerification,
  type DiplomaVerification,
  decodeCardPackage,
  decodeDiplomaPackage,
  decodeGradePackage,
  decodeKwitansi,
  type GradePackage,
  type GradeVerification,
  type KwitansiPackage,
  type KwitansiVerification,
  kwitansiKey,
  type ProofTrail,
  programIdOfCode,
  REPORT_STATUS,
  type SealSummary,
  type SharedDiploma,
  VERIFICATION_BASIS,
  verifyCardPackage,
  verifyDiplomaPackage,
  verifyGradePackage,
  verifyKwitansi,
} from '@elise/credentials'
import { readCardChain, readDiplomaLink, readGradeChain, readKwitansiChain } from '@elise/credentials/reads'
import {
  type ProofBasis,
  type ProvenCard,
  type ProvenCredential,
  type ProvenDisbursement,
  type ProvenLedger,
  type ProvenReport,
  proveCard,
  proveCredential,
  proveDisbursement,
  proveLedger,
  proveReport,
} from '@elise/stateproof'
import type { Hex, PublicClient } from 'viem'

export const KINDS = ['ijazah', 'nilai', 'ktm', 'kwitansi'] as const
export type Kind = (typeof KINDS)[number]

export type Detected =
  | { kind: 'ijazah'; pkg: SharedDiploma }
  | { kind: 'nilai'; pkg: GradePackage }
  | { kind: 'ktm'; pkg: CardPackage }
  | { kind: 'kwitansi'; pkg: KwitansiPackage }

export class PackageError extends Error {}
export class NetworkError extends Error {}

/** The package part of a verifier link (`…/ijazah/#<package>`) or a bare fragment. */
export const fragmentOf = (input: string) => {
  const s = input.trim()
  const i = s.indexOf('#')
  return (i >= 0 ? s.slice(i + 1) : s).trim()
}

/** Recognises a diploma, grade, KTM or kwitansi package, as the verifier does. Throws PackageError. */
export function detect(input: unknown): Detected {
  if (typeof input !== 'string' || !input.trim()) throw new PackageError('Kirim tautan bukti atau fragmennya sebagai teks')
  if (input.length > 16_000) throw new PackageError('Tautan bukti terlalu panjang')
  const f = fragmentOf(input)
  const attempts: [Kind, (s: string) => unknown][] = [
    ['nilai', decodeGradePackage],
    ['ktm', decodeCardPackage],
    ['kwitansi', decodeKwitansi],
    ['ijazah', decodeDiplomaPackage],
  ]
  for (const [kind, decode] of attempts) {
    try {
      return { kind, pkg: decode(f) } as Detected
    } catch {}
  }
  throw new PackageError('Bukan bukti nilai, ijazah, KTM, atau kwitansi ELISE, atau terpotong saat disalin')
}

export type Check = { id: string; status: 'ok' | 'warn' | 'fail'; detail: string }
export type Status = { code: string; label: string; en: string }
export type Issuer = { programId: Hex; campus: string; prodi: string } | null

/**
 * What the answer rests on. `anchored`: the record is proven at the consortium block anchored on the public chain.
 * `sealed`: written after the last anchor, but proven at the latest block a quorum of the pinned QBFT validators signed
 * (evidence, not final). `consortium`: the consortium RPC alone (proof pending or unavailable, or nothing to prove).
 */
export type Assurance = 'anchored' | 'sealed' | 'consortium'

/** The proofs behind a result (bigints as decimal strings). */
export type Proof = {
  anchored: { state: 'proven'; blockNumber: string; seal: SealJson | null } | { state: 'unavailable'; reason: string } | null
  sealed: { state: 'proven'; blockNumber: string; seal: SealJson | null; holds: boolean } | { state: 'unavailable'; reason: string } | null
}
export type SealJson =
  | { state: 'sealed' | 'insufficient'; signers: { address: string; name: string }[]; total: number; quorum: number }
  | { state: 'notApplicable' | 'unpinned'; reason: string }

export type VerifyResult = {
  kind: Kind
  /** no check failed (see `outcome` and `checks` for why not); for ijazah/ktm see `provisional` too */
  valid: boolean
  /**
   * The result passes, but the record is not proven at the anchored block yet ("Terverifikasi — menunggu anchor").
   * Re-check after the next anchor before relying on it alone.
   */
  provisional: boolean
  assurance: Assurance
  proof: Proof
  outcome: string
  status: Status
  issuer: Issuer
  checks: Check[]
} & (
  | {
      kind: 'ijazah'
      tokenId: number
      anchored: { state: 'proven'; blockNumber: string } | { state: 'pending' | 'unavailable'; reason: string }
      /** the holder's own claims, only when the signed content is verified */
      subject: { name: string; title: string; awardingBody: string; gpa: string; semesterId: number } | null
      disclosures: { semesterId: number; courseCode: string; title: string; ok: boolean }[]
      hiddenCourses: number
      /** the diploma's holder address (the student's diploma address) as the checks proved it; null unless valid */
      holderAddress: Hex | null
    }
  | {
      kind: 'nilai'
      semesterId: number
      reportStatus: Status
      record: { courseCode: string; letterGrade: string; scoreX100: number; credits: number } | null
    }
  | {
      kind: 'ktm'
      cardId: number
      authentic: boolean
      validUntil: string | null
      revokedAt: string | null
      revealed: { field: string; label: string; value: string }[]
      /** the card's holder address (the student's card address) as the checks proved it; null unless active and genuine */
      holderAddress: Hex | null
    }
  | { kind: 'kwitansi'; receipt: 'pembayaran' | 'refund' | 'dana'; genuine: boolean }
)

/** a result that passes against the consortium RPC but is not proven at the anchored block yet */
const AWAITING_ANCHOR: Status = {
  code: 'MENUNGGU_ANCHOR',
  label: VERIFICATION_BASIS.MENUNGGU_ANCHOR.label,
  en: VERIFICATION_BASIS.MENUNGGU_ANCHOR.en,
}
const DIPLOMA_STATUS: Record<string, Status> = {
  valid: { code: 'BERLAKU', label: 'Asli dan berlaku', en: 'Valid' },
  provisional: AWAITING_ANCHOR,
  revoked: { code: 'DICABUT', label: 'Dicabut', en: 'Revoked' },
  notFound: { code: 'TIDAK_ADA', label: 'Tidak ditemukan', en: 'Not found' },
  invalid: { code: 'TIDAK_SAH', label: 'Tidak lolos pemeriksaan', en: 'Invalid' },
}
const GRADE_STATUS: Record<string, Status> = {
  valid: { code: 'SESUAI', label: 'Sesuai laporan yang terverifikasi', en: 'Matches the verified report' },
  revised: { code: 'DIREVISI', label: 'Sudah direvisi', en: 'Revised' },
  reported: { code: 'BELUM_TERVERIFIKASI', label: 'Belum terverifikasi', en: 'Not verified' },
  unknown: { code: 'TIDAK_TERBUKTI', label: 'Tidak terbukti', en: 'Not proven' },
  invalid: { code: 'TIDAK_SAH', label: 'Tidak lolos pemeriksaan', en: 'Invalid' },
}
const CARD_OUTCOME: Record<string, Status> = {
  aktif: { code: 'AKTIF', label: CARD_STATE.AKTIF.label, en: CARD_STATE.AKTIF.en },
  kedaluwarsa: { code: 'KEDALUWARSA', label: CARD_STATE.KEDALUWARSA.label, en: CARD_STATE.KEDALUWARSA.en },
  dicabut: { code: 'DICABUT', label: CARD_STATE.DICABUT.label, en: CARD_STATE.DICABUT.en },
  digantikan: { code: 'DIGANTIKAN', label: CARD_STATE.DIGANTIKAN.label, en: CARD_STATE.DIGANTIKAN.en },
  palsu: { code: 'PALSU', label: 'Palsu', en: 'Forged' },
  'tidak-ditemukan': { code: 'TIDAK_ADA', label: CARD_STATE.TIDAK_ADA.label, en: CARD_STATE.TIDAK_ADA.en },
}
const KWITANSI_STATUS: Record<string, Status> = {
  valid: { code: 'TERCATAT', label: 'Tercatat bank dan kampus', en: 'Recorded by bank and campus' },
  unbooked: { code: 'TIDAK_DIBUKUKAN', label: 'Tidak dibukukan kampus', en: 'Not booked by the campus' },
  pending: { code: 'MENUNGGU_KONFIRMASI', label: 'Menunggu konfirmasi', en: 'Awaiting confirmation' },
  disputed: { code: 'DITERIMA_KURANG', label: 'Diterima kurang', en: 'Received short' },
  unknown: { code: 'TIDAK_TERBUKTI', label: 'Tidak terbukti', en: 'Not proven' },
  invalid: { code: 'TIDAK_SAH', label: 'Tidak lolos pemeriksaan', en: 'Invalid' },
}
const statusOf = (table: Record<string, Status>, outcome: string): Status =>
  table[outcome] ?? { code: outcome, label: outcome, en: outcome }

const checksOf = (cs: { id: string; status: 'ok' | 'warn' | 'fail'; detail: string }[]): Check[] =>
  cs.map(c => ({ id: c.id, status: c.status, detail: c.detail }))
const iso = (unix: number) => (unix ? new Date(unix * 1000).toISOString() : null)

const sealJson = (s: SealSummary | undefined): SealJson | null => {
  if (!s) return null
  return 'signers' in s
    ? { state: s.state, signers: s.signers.map(v => ({ address: v.address, name: v.name })), total: s.total, quorum: s.quorum }
    : { state: s.state, reason: s.reason }
}

/** A verification's proof trail as JSON, and the assurance it gives (`anchoredOk`: the `anchored` check passed). */
function proofOf(trail: ProofTrail, anchoredOk: boolean): { proof: Proof; assurance: Assurance } {
  const a = trail.anchored
  const s = trail.sealed
  const proof: Proof = {
    anchored: !a
      ? null
      : a.state === 'proven'
        ? { state: 'proven', blockNumber: String(a.blockNumber), seal: sealJson(a.seal) }
        : { state: 'unavailable', reason: a.reason },
    sealed: !s
      ? null
      : s.state === 'proven'
        ? { state: 'proven', blockNumber: String(s.blockNumber), seal: sealJson(s.seal), holds: s.holds }
        : { state: 'unavailable', reason: s.reason },
  }
  const assurance: Assurance =
    anchoredOk && a?.state === 'proven'
      ? 'anchored'
      : s?.state === 'proven' && s.holds && s.seal?.state === 'sealed'
        ? 'sealed'
        : 'consortium'
  return { proof, assurance }
}

export type Network = {
  consortiumRpc: string
  consortiumChainId: number
  publicRpc: string
  publicChainId: number
  deployment: Pick<ConsortiumDeployment, 'sbt' | 'anchor' | 'payments' | 'fund' | 'cards'>
  anchorRegistry: PublicDeployment['anchorRegistry']
  /** the consortium's QBFT validators pinned for seal checks (VALIDATORS_FILE); empty = none (an anvil consortium) */
  validators?: PinnedValidator[]
  /** program code → names, for `issuer` */
  programs: { code: string; campus: string; prodi: string }[]
}

/** The real verifier against the consortium RPC and the anchored public chain. */
export function chainVerifier(net: Network) {
  const programs = net.programs.map(p => ({ ...p, programId: programIdOf(p.code) }))
  const issuerOf = (programId: string | null | undefined): Issuer => {
    const p = programId ? programs.find(x => x.programId.toLowerCase() === programId.toLowerCase()) : undefined
    return p ? { programId: p.programId, campus: p.campus, prodi: p.prodi } : null
  }
  let consortium: Promise<PublicClient> | null = null
  const client = () => {
    consortium ??= (async () => {
      const { client: c } = connect(net.consortiumRpc, net.consortiumChainId)
      const id = await c.getChainId().catch(() => {
        throw new NetworkError('Jaringan konsorsium tidak bisa dihubungi')
      })
      if (id !== net.consortiumChainId) throw new NetworkError(`RPC konsorsium melayani chain ${id}, bukan ${net.consortiumChainId}`)
      return c
    })()
    consortium.catch(() => {
      consortium = null
    })
    return consortium
  }
  const reads = <T>(p: Promise<T>) =>
    p.catch(e => {
      throw e instanceof NetworkError ? e : new NetworkError('Jaringan konsorsium tidak bisa dihubungi')
    })
  async function publicChain<T>(prove: () => Promise<T>): Promise<T | { state: 'unavailable'; reason: string }> {
    const id = await connect(net.publicRpc, net.publicChainId)
      .client.getChainId()
      .catch(() => null)
    if (id === null) return { state: 'unavailable', reason: 'jaringan publik tidak bisa dihubungi' }
    if (id !== net.publicChainId) return { state: 'unavailable', reason: `RPC publik melayani chain ${id}, bukan ${net.publicChainId}` }
    return prove().catch(e => ({ state: 'unavailable' as const, reason: (e as Error).message.split('\n')[0] ?? 'bukti gagal' }))
  }
  const validators = net.validators ?? []
  const proofOpts = { consortiumRpc: net.consortiumRpc, publicRpc: net.publicRpc, anchorRegistry: net.anchorRegistry, validators }
  /** proves at the anchored block; for a provisional result and a pinned validator set, again at the latest sealed block */
  async function withProofs<P extends { state: string }, R extends { provisional: boolean }>(
    prove: (at: ProofBasis) => Promise<P>,
    decide: (anchored: P | { state: 'unavailable'; reason: string }, sealed?: P) => R | Promise<R>,
  ): Promise<R> {
    const anchored = await publicChain<P>(() => prove('anchored'))
    const first = await decide(anchored)
    if (!first.provisional || validators.length === 0) return first
    return decide(anchored, await prove('sealed'))
  }

  async function diploma(shared: SharedDiploma): Promise<VerifyResult> {
    const c = await client()
    const { pkg, reads: r } = await reads(readDiplomaLink(c, { sbt: net.deployment.sbt, anchor: net.deployment.anchor }, shared))
    const seen: { proven: ProvenCredential | { state: 'unavailable'; reason: string } | null } = { proven: null }
    const v: DiplomaVerification = r.credential
      ? await withProofs<ProvenCredential, DiplomaVerification>(
          at => proveCredential({ ...proofOpts, at, sbt: net.deployment.sbt, tokenId: BigInt(pkg.tokenId) }),
          (anchored, sealed) => {
            seen.proven = anchored
            return verifyDiplomaPackage(pkg, { ...r, anchored, ...(sealed ? { sealed } : {}) })
          },
        )
      : await verifyDiplomaPackage(pkg, r)
    const proven = seen.proven
    const failed = (id: string) => v.checks.some(x => x.id === id && x.status === 'fail')
    const outcome = v.outcome
    // the package's own claims count only when the signed content is the one on-chain
    const verified = !['found', 'issuer', 'credentialHash', 'anchored'].some(failed)
    const s = pkg.vc.credentialSubject
    const anchored: Extract<VerifyResult, { kind: 'ijazah' }>['anchored'] = !proven
      ? { state: 'unavailable', reason: 'ijazah tidak ditemukan' }
      : proven.state === 'unavailable'
        ? { state: 'unavailable', reason: proven.reason }
        : BigInt(proven.credentialHash) === 0n
          ? { state: 'pending', reason: 'ijazah terbit setelah anchor terakhir ke jaringan publik' }
          : { state: 'proven', blockNumber: String(proven.blockNumber) }
    return {
      kind: 'ijazah',
      valid: v.valid,
      provisional: v.provisional,
      ...proofOf(v.trail, anchored.state === 'proven' && !failed('anchored')),
      outcome,
      status: statusOf(DIPLOMA_STATUS, outcome),
      issuer: verified ? issuerOf(s.elise.programId) : null,
      checks: checksOf(v.checks),
      tokenId: pkg.tokenId,
      anchored,
      subject: verified
        ? {
            name: s.name,
            title: s.achieved.title,
            awardingBody: s.achieved.awardingBody,
            gpa: s.achieved.gpa,
            semesterId: s.achieved.semesterId,
          }
        : null,
      disclosures: v.disclosures.map(d => ({ semesterId: d.semesterId, courseCode: d.courseCode, title: d.title, ok: d.ok })),
      hiddenCourses: v.hiddenCourses,
      holderAddress: v.valid ? addressOfDid(s.id) : null,
    }
  }

  async function grade(pkg: GradePackage): Promise<VerifyResult> {
    const c = await client()
    const live = await reads(readGradeChain(c, { anchor: net.deployment.anchor }, pkg))
    const v: GradeVerification = await withProofs<ProvenReport, GradeVerification>(
      at => proveReport({ ...proofOpts, at, anchor: net.deployment.anchor, programId: pkg.programId, semesterId: pkg.semesterId }),
      (anchored, sealed) => verifyGradePackage(pkg, { ...live, anchored, ...(sealed ? { sealed } : {}) }),
    )
    const r = pkg.record
    return {
      kind: 'nilai',
      valid: v.outcome === 'valid',
      provisional: v.provisional,
      ...proofOf(
        v.trail,
        v.checks.some(x => x.id === 'anchored' && x.status === 'ok'),
      ),
      outcome: v.outcome,
      status: v.provisional ? AWAITING_ANCHOR : statusOf(GRADE_STATUS, v.outcome),
      issuer: issuerOf(pkg.programId),
      checks: checksOf(v.checks),
      semesterId: pkg.semesterId,
      reportStatus: { code: v.status, label: REPORT_STATUS[v.status].label, en: REPORT_STATUS[v.status].en },
      record:
        v.outcome === 'valid' ? { courseCode: r.courseCode, letterGrade: r.letterGrade, scoreX100: r.scoreX100, credits: r.credits } : null,
    }
  }

  async function card(pkg: CardPackage): Promise<VerifyResult> {
    const cards = net.deployment.cards
    const c = await client()
    const r = await reads(readCardChain(c, { cards, anchor: net.deployment.anchor }, pkg))
    let covered = false
    const v: CardVerification = await withProofs<ProvenCard, CardVerification>(
      at => proveCard({ ...proofOpts, at, cards, cardId: BigInt(pkg.cardId) }),
      async (anchored, sealed) => {
        const out = await verifyCardPackage(pkg, { ...r, anchored, ...(sealed ? { sealed } : {}) })
        const proof = out.checks.find(x => x.id === 'anchored')
        covered = anchored.state === 'proven' && anchored.issuedAt !== 0 && proof?.status !== 'fail'
        return out
      },
    )
    return {
      kind: 'ktm',
      valid: v.outcome === 'aktif',
      provisional: v.provisional,
      ...proofOf(v.trail, covered),
      outcome: v.outcome,
      status: v.provisional ? AWAITING_ANCHOR : statusOf(CARD_OUTCOME, v.outcome),
      issuer: issuerOf(v.card?.programId),
      checks: checksOf(v.checks),
      cardId: pkg.cardId,
      authentic: v.authentic,
      validUntil: v.card ? iso(v.card.validUntil) : null,
      revokedAt: v.card ? iso(v.card.revokedAt) : null,
      // what the holder chose to reveal, only on a card that is the one the campus issued
      revealed: v.authentic
        ? v.revealed.filter(f => f.field !== 'foto').map(f => ({ field: f.field, label: f.label, value: f.value }))
        : [],
      holderAddress: v.outcome === 'aktif' && v.authentic && v.card ? v.card.holder : null,
    }
  }

  async function kwitansi(pkg: KwitansiPackage): Promise<VerifyResult> {
    const c = await client()
    const { payments, fund } = net.deployment
    const live = await reads(readKwitansiChain(c, { payments, fund }, pkg))
    const key = kwitansiKey(pkg)
    const v: KwitansiVerification = await withProofs<ProvenLedger | ProvenDisbursement, KwitansiVerification>(
      at =>
        pkg.kind === 'dana'
          ? proveDisbursement({ ...proofOpts, at, fund, fundId: pkg.fund.fundId, semesterId: pkg.fund.semesterId, nimHash: key })
          : proveLedger({ ...proofOpts, at, payments, programId: programIdOfCode(pkg.payment.program), receipt: key }),
      (anchored, sealed) => verifyKwitansi(pkg, { ...live, anchored, ...(sealed ? { sealed } : {}) }),
    )
    return {
      kind: 'kwitansi',
      valid: v.outcome === 'valid',
      provisional: v.provisional,
      ...proofOf(
        v.trail,
        v.checks.some(x => x.id === 'anchored' && x.status === 'ok'),
      ),
      outcome: v.outcome,
      status: v.provisional ? AWAITING_ANCHOR : statusOf(KWITANSI_STATUS, v.outcome),
      issuer: pkg.kind === 'dana' ? null : issuerOf(programIdOfCode(pkg.payment.program)),
      checks: checksOf(v.checks),
      receipt: pkg.kind,
      genuine: v.genuine,
    }
  }

  return (d: Detected): Promise<VerifyResult> =>
    d.kind === 'ijazah' ? diploma(d.pkg) : d.kind === 'nilai' ? grade(d.pkg) : d.kind === 'ktm' ? card(d.pkg) : kwitansi(d.pkg)
}

export type Verifier = ReturnType<typeof chainVerifier>

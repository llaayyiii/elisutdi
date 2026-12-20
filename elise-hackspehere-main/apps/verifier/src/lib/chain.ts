// Network I/O for the views. Every decision is made by @elise/credentials; @elise/stateproof proves each record (diploma,
// KTM, grade report, payment / refund / fund disbursement, document records) against the block hash anchored on the
// public chain and, for a record written after the last anchor, against the latest block a quorum of the validators
// pinned in config.json signed. Nothing here talks to an ELISE server.
import { anchorRegistryAbi, connect, findAnchorTx } from '@elise/chain'
import {
  assessDocument,
  type CardPackage,
  type CardVerification,
  credentialErrorText,
  type DiplomaVerification,
  type DocumentAssessment,
  type GradePackage,
  type GradeVerification,
  type KwitansiPackage,
  type KwitansiVerification,
  kwitansiKey,
  programIdOfCode,
  type SharedDiploma,
  sha256Hex,
  verifyCardPackage,
  verifyDiplomaPackage,
  verifyGradePackage,
  verifyKwitansi,
} from '@elise/credentials'
import { readCardChain, readDiplomaLink, readDocumentRecords, readGradeChain, readKwitansiChain } from '@elise/credentials/reads'
import {
  type ProofBasis,
  type ProvenCard,
  type ProvenCredential,
  type ProvenDisbursement,
  type ProvenLedger,
  proveCard,
  proveCredential,
  proveDisbursement,
  proveDocuments,
  proveLedger,
  proveReport,
} from '@elise/stateproof'
import type { Hex, PublicClient } from 'viem'
import type { VerifierConfig } from './config.ts'
import { createT, type Locale } from './i18n.ts'

export class NetworkError extends Error {}

const clients = new Map<string, Promise<PublicClient>>()

/** Read client for the consortium, refusing an RPC that serves a different chain than config.json names. */
function consortium(cfg: VerifierConfig, locale: Locale): Promise<PublicClient> {
  const t = createT(locale)
  const key = `${cfg.consortiumRpc}|${cfg.consortiumChainId}|${locale}`
  let p = clients.get(key)
  if (!p) {
    p = (async () => {
      const { client } = connect(cfg.consortiumRpc, cfg.consortiumChainId)
      const id = await client.getChainId().catch(() => {
        throw new NetworkError(t('net.unreachable'))
      })
      if (id !== cfg.consortiumChainId)
        throw new NetworkError(t('net.wrongChain', { got: String(id), want: String(cfg.consortiumChainId) }))
      return client
    })()
    p.catch(() => clients.delete(key))
    clients.set(key, p)
  }
  return p
}

const network = <T>(p: Promise<T>, locale: Locale) =>
  p.catch(e => {
    throw e instanceof NetworkError ? e : new NetworkError(createT(locale)('net.unreachable'))
  })

const proofOpts = (cfg: VerifierConfig, at: ProofBasis) => ({
  consortiumRpc: cfg.consortiumRpc,
  publicRpc: cfg.publicRpc,
  anchorRegistry: cfg.anchorRegistry,
  validators: cfg.validators,
  at,
})

/**
 * Proves at the anchored block and decides; when the result is only provisional and config.json pins a validator set,
 * proves again at the latest validator-sealed block and decides with that evidence too.
 */
async function withProofs<P extends { state: string }, R extends { provisional: boolean }>(
  cfg: VerifierConfig,
  locale: Locale,
  prove: (at: ProofBasis) => Promise<P>,
  decide: (anchored: P | { state: 'unavailable'; reason: string }, sealed?: P) => R | Promise<R>,
): Promise<R> {
  const anchored = await withPublicChain<P>(cfg, locale, () => prove('anchored'))
  const first = await decide(anchored)
  if (!first.provisional || cfg.validators.length === 0) return first
  return decide(anchored, await prove('sealed'))
}

/** Reads the report live, proves it at the anchored (and if needed the sealed) block, and decides. */
export async function checkGrade(cfg: VerifierConfig, pkg: GradePackage, locale: Locale): Promise<GradeVerification> {
  const client = await consortium(cfg, locale)
  const reads = await network(readGradeChain(client, { anchor: cfg.anchor }, pkg), locale)
  return withProofs(
    cfg,
    locale,
    at => proveReport({ ...proofOpts(cfg, at), anchor: cfg.anchor, programId: pkg.programId, semesterId: pkg.semesterId }),
    (anchored, sealed) => verifyGradePackage(pkg, { ...reads, anchored, ...(sealed ? { sealed } : {}) }, locale),
  )
}

/**
 * Recomputes the kwitansi's hashes in this browser, reads PaymentLedger / EducationFund for them, then proves the same
 * storage. The reads go first: the public RPC proxy serves those proofs only for keys the verifier just read.
 */
export async function checkKwitansi(cfg: VerifierConfig, pkg: KwitansiPackage, locale: Locale): Promise<KwitansiVerification> {
  const { payments, fund } = cfg
  if (!payments || !fund) throw new NetworkError(createT(locale)('net.noPayments'))
  const client = await consortium(cfg, locale)
  const reads = await network(readKwitansiChain(client, { payments, fund }, pkg), locale)
  const key = kwitansiKey(pkg)
  const prove = (at: ProofBasis): Promise<ProvenLedger | ProvenDisbursement> =>
    pkg.kind === 'dana'
      ? proveDisbursement({ ...proofOpts(cfg, at), fund, fundId: pkg.fund.fundId, semesterId: pkg.fund.semesterId, nimHash: key })
      : proveLedger({ ...proofOpts(cfg, at), payments, programId: programIdOfCode(pkg.payment.program), receipt: key })
  return withProofs(cfg, locale, prove, (anchored, sealed) =>
    verifyKwitansi(pkg, { ...reads, anchored, ...(sealed ? { sealed } : {}) }, locale),
  )
}

/**
 * Reads the card's record, state and program key, rebuilds the signed card from the package in this browser, and
 * proves the card's storage at the latest block anchored on the public chain (and, for a newer card, the sealed one).
 */
export async function checkCard(
  cfg: VerifierConfig,
  pkg: CardPackage,
  locale: Locale,
): Promise<CardVerification & { anchoredBlock: bigint | null }> {
  const cards = cfg.cards
  if (!cards) throw new NetworkError(createT(locale)('net.noCards'))
  const client = await consortium(cfg, locale)
  const reads = await network(readCardChain(client, { cards, anchor: cfg.anchor }, pkg), locale)
  const result = await withProofs<ProvenCard, CardVerification>(
    cfg,
    locale,
    at => proveCard({ ...proofOpts(cfg, at), cards, cardId: BigInt(pkg.cardId) }),
    (anchored, sealed) => verifyCardPackage(pkg, { ...reads, anchored, ...(sealed ? { sealed } : {}) }, locale),
  )
  const a = result.trail.anchored
  return { ...result, anchoredBlock: a?.state === 'proven' ? a.blockNumber : null }
}

export type PublicAnchor = { consortiumBlock: bigint; anchoredAt: number; txHash: Hex | null; publicBlock: number | null }

/**
 * When and in which public transaction consortium block `consortiumBlock` was anchored: `anchoredAt` by eth_call, the
 * transaction from the registry's Anchored event near that time (null when the public RPC refuses log queries).
 */
export async function locateAnchor(cfg: VerifierConfig, consortiumBlock: bigint): Promise<PublicAnchor | null> {
  const { client } = connect(cfg.publicRpc, cfg.publicChainId)
  const anchoredAt = Number(
    await client.readContract({ address: cfg.anchorRegistry, abi: anchorRegistryAbi, functionName: 'anchoredAt', args: [consortiumBlock] }),
  )
  if (!anchoredAt) return null
  const tx = await findAnchorTx(client, cfg.anchorRegistry, consortiumBlock, anchoredAt)
  return { consortiumBlock, anchoredAt, txHash: tx?.txHash ?? null, publicBlock: tx?.publicBlock ?? null }
}

/** Runs a proof only when the public RPC answers for the chain config.json names. */
async function withPublicChain<T>(
  cfg: VerifierConfig,
  locale: Locale,
  prove: () => Promise<T>,
): Promise<T | { state: 'unavailable'; reason: string }> {
  const t = createT(locale)
  const publicId = await connect(cfg.publicRpc, cfg.publicChainId)
    .client.getChainId()
    .catch(() => null)
  if (publicId === null) return { state: 'unavailable', reason: t('net.publicUnreachable') }
  if (publicId !== cfg.publicChainId)
    return { state: 'unavailable', reason: t('net.publicWrongChain', { got: String(publicId), want: String(cfg.publicChainId) }) }
  return prove()
}

/** SHA-256 of a file the checker picked, computed here; the file is never uploaded. */
export const sha256OfFile = async (file: Blob): Promise<Hex> => sha256Hex(await file.arrayBuffer())

export type DiplomaCheck = Awaited<ReturnType<typeof readDiplomaLink>> & { result: DiplomaVerification }

/** Phase 1: consortium reads only (fast). The link is rebuilt into the signed package with the token's record. */
export async function checkDiploma(cfg: VerifierConfig, shared: SharedDiploma, locale: Locale): Promise<DiplomaCheck> {
  const client = await consortium(cfg, locale)
  const { pkg, reads } = await network(readDiplomaLink(client, { sbt: cfg.sbt, anchor: cfg.anchor }, shared), locale)
  return { pkg, reads, result: await verifyDiplomaPackage(pkg, reads, locale) }
}

/** Phase 2: the SBT storage proven at the latest anchored block, then the same decision including it. */
export async function proveDiploma(
  cfg: VerifierConfig,
  phase1: DiplomaCheck,
  locale: Locale,
): Promise<{ proven: ProvenCredential; result: DiplomaVerification }> {
  const prove = (at: ProofBasis) => proveCredential({ ...proofOpts(cfg, at), sbt: cfg.sbt, tokenId: BigInt(phase1.pkg.tokenId) })
  const proven: ProvenCredential = await withPublicChain<ProvenCredential>(cfg, locale, () => prove('anchored'))
  const result = await verifyDiplomaPackage(phase1.pkg, { ...phase1.reads, anchored: proven }, locale)
  if (!result.provisional || cfg.validators.length === 0) return { proven, result }
  const sealed = await prove('sealed')
  return { proven, result: await verifyDiplomaPackage(phase1.pkg, { ...phase1.reads, anchored: proven, sealed }, locale) }
}

export type DocumentCheck = { sha256: Hex; assessment: DocumentAssessment }

/**
 * Hashes the file in this browser (never uploaded), asks DocumentRegistry who recorded that hash, and proves those
 * records (claimants and each record, revocation included) at the anchored block.
 */
export async function checkDocument(cfg: VerifierConfig, file: Blob, locale: Locale): Promise<DocumentCheck> {
  const sha256 = await sha256Hex(await file.arrayBuffer()).catch(e => {
    throw new Error(credentialErrorText((e as Error).message, locale))
  })
  const client = await consortium(cfg, locale)
  const records = await network(readDocumentRecords(client, { documents: cfg.documents }, sha256), locale)
  const assessment = await withProofs(
    cfg,
    locale,
    at => proveDocuments({ ...proofOpts(cfg, at), documents: cfg.documents, sha256 }),
    (anchored, sealed) => assessDocument(records, locale, { anchored, ...(sealed ? { sealed } : {}) }),
  )
  return { sha256, assessment }
}

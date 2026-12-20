// The consortium reads the verifier decisions need, done with any viem PublicClient (browser or Node).
// For diplomas the answers come from an RPC the verifier does not have to trust: @elise/stateproof proves the
// SBT part against the block hash anchored on the public chain.
import {
  academicAnchorAbi,
  CARD_STATE,
  diplomaSBTAbi,
  documentRegistryAbi,
  educationFundAbi,
  paymentLedgerAbi,
  STATUS,
  studentCardRegistryAbi,
} from '@elise/chain'
import type { Hex, PublicClient } from 'viem'
import type { CardChainReads, CardPackage } from './card.ts'
import type { DocumentRecord } from './documents.ts'
import type { GradeChainReads, GradePackage } from './grade.ts'
import { type KwitansiPackage, type KwitansiReads, kwitansiKey, programIdOfCode } from './kwitansi.ts'
import { type DiplomaPackage, type DiplomaToken, diplomaPackageOf, type SharedDiploma } from './package.ts'
import type { DiplomaChainReads } from './verify.ts'

/** DiplomaSBT.credential + ownerOf for a token; null when the token does not exist. */
export async function readDiplomaToken(client: PublicClient, at: { sbt: Hex }, tokenId: number): Promise<DiplomaToken | null> {
  const sbt = { address: at.sbt, abi: diplomaSBTAbi } as const
  const id = BigInt(tokenId)
  const [credential, owner] = await Promise.all([
    client.readContract({ ...sbt, functionName: 'credential', args: [id] }).catch(() => null),
    client.readContract({ ...sbt, functionName: 'ownerOf', args: [id] }).catch(() => null),
  ])
  return credential && owner ? { credential: { ...credential, semesterId: Number(credential.semesterId) }, owner } : null
}

/** The rest of what verifyDiplomaPackage needs for a package already rebuilt from that token. */
export async function readDiplomaChain(
  client: PublicClient,
  at: { anchor: Hex },
  pkg: DiplomaPackage,
  token: DiplomaToken | null,
): Promise<DiplomaChainReads> {
  if (!token) return { credential: null, owner: null, programIssuer: `0x${'0'.repeat(40)}`, histories: [] }
  const { elise } = pkg.vc.credentialSubject
  const anchor = { address: at.anchor, abi: academicAnchorAbi } as const
  const [programIssuer, histories] = await Promise.all([
    client.readContract({ ...anchor, functionName: 'programIssuer', args: [elise.programId] }),
    Promise.all(
      elise.sources.map(async s => {
        const [[issued, attested], alignedRoot] = await Promise.all([
          client.readContract({ ...anchor, functionName: 'history', args: [elise.programId, s.semesterId] }),
          client.readContract({ ...anchor, functionName: 'alignedRoot', args: [elise.programId, s.semesterId] }),
        ])
        return { semesterId: s.semesterId, issuerRoots: issued.map(e => e.root), authorityRoots: attested.map(e => e.root), alignedRoot }
      }),
    ),
  ])
  return { credential: token.credential, owner: token.owner, programIssuer, histories }
}

/** A shared link → the full package it stands for (rebuilt with the token's on-chain record) and the chain reads. */
export async function readDiplomaLink(
  client: PublicClient,
  at: { sbt: Hex; anchor: Hex },
  shared: SharedDiploma,
): Promise<{ pkg: DiplomaPackage; reads: DiplomaChainReads }> {
  const token = await readDiplomaToken(client, at, shared.tokenId)
  const pkg = diplomaPackageOf(shared, token)
  return { pkg, reads: await readDiplomaChain(client, at, pkg, token) }
}

/** What verifyGradePackage needs: status, alignedRoot, both histories, and verifyRecord run by the contract. */
export async function readGradeChain(client: PublicClient, at: { anchor: Hex }, pkg: GradePackage): Promise<GradeChainReads> {
  const anchor = { address: at.anchor, abi: academicAnchorAbi } as const
  const key = [pkg.programId, pkg.semesterId] as const
  const [[status], alignedRoot, [issued, attested], contract] = await Promise.all([
    client.readContract({ ...anchor, functionName: 'status', args: key }),
    client.readContract({ ...anchor, functionName: 'alignedRoot', args: key }),
    client.readContract({ ...anchor, functionName: 'history', args: key }),
    client.readContract({ ...anchor, functionName: 'verifyRecord', args: [...key, pkg.record, pkg.proof] }),
  ])
  return {
    status: STATUS[status] ?? 'MENUNGGU',
    alignedRoot,
    issuerRoots: issued.map(e => e.root),
    authorityRoots: attested.map(e => e.root),
    contract,
  }
}

/** DocumentRegistry.recordsOf(sha256): every program's record of the file, oldest first. */
export async function readDocumentRecords(client: PublicClient, at: { documents: Hex }, sha256: Hex): Promise<DocumentRecord[]> {
  const rows = await client.readContract({ address: at.documents, abi: documentRegistryAbi, functionName: 'recordsOf', args: [sha256] })
  return rows.map(r => ({
    programId: r.programId,
    kind: r.kind,
    issuer: r.issuer,
    recordedAt: Number(r.recordedAt),
    ref: r.ref,
    revoked: r.revoked,
    reasonHash: r.reasonHash,
  }))
}

/** PaymentLedger (payments, refunds) or EducationFund (fund disbursements) reads for the key the kwitansi recomputes. */
export async function readKwitansiChain(
  client: PublicClient,
  at: { payments: Hex; fund: Hex },
  pkg: KwitansiPackage,
): Promise<KwitansiReads> {
  const key = kwitansiKey(pkg)
  if (pkg.kind === 'dana') {
    const fund = { address: at.fund, abi: educationFundAbi } as const
    const [d, [, nameHash]] = await Promise.all([
      client.readContract({ ...fund, functionName: 'disbursement', args: [pkg.fund.fundId, pkg.fund.semesterId, key] }),
      client.readContract({ ...fund, functionName: 'funds', args: [pkg.fund.fundId] }),
    ])
    return {
      disbursement: {
        state: d.state,
        programId: d.programId,
        amountHash: d.amountHash,
        receivedHash: d.receivedHash,
        settledAt: Number(d.settledAt),
        acknowledgedAt: Number(d.acknowledgedAt),
      },
      nameHash,
    }
  }
  const ledger = { address: at.payments, abi: paymentLedgerAbi } as const
  const programId = programIdOfCode(pkg.payment.program)
  const [e, f] = await Promise.all([
    client.readContract({ ...ledger, functionName: 'entry', args: [programId, key] }),
    client.readContract({ ...ledger, functionName: 'refund', args: [programId, key] }),
  ])
  return {
    entry: { programId: e.programId, feeType: e.feeType, bankAt: Number(e.bankAt), campusAt: Number(e.campusAt) },
    refund: {
      state: f.state,
      refundReceipt: f.refundReceipt,
      amountHash: f.amountHash,
      receivedHash: f.receivedHash,
      recordedAt: Number(f.recordedAt),
      confirmedAt: Number(f.confirmedAt),
    },
  }
}

/** StudentCardRegistry.card + state, the program's current key, and the status of the card's basis semester. */
export async function readCardChain(
  client: PublicClient,
  at: { cards: Hex; anchor: Hex },
  pkg: Pick<CardPackage, 'cardId'>,
): Promise<CardChainReads> {
  const cards = { address: at.cards, abi: studentCardRegistryAbi } as const
  const id = BigInt(pkg.cardId)
  const [c, state] = await Promise.all([
    client.readContract({ ...cards, functionName: 'card', args: [id] }),
    client.readContract({ ...cards, functionName: 'state', args: [id] }),
  ])
  if (c.issuedAt === 0n) return { card: null, state: 'TIDAK_ADA', programIssuer: '0x0000000000000000000000000000000000000000' }
  const anchor = { address: at.anchor, abi: academicAnchorAbi } as const
  const [programIssuer, [status]] = await Promise.all([
    client.readContract({ ...anchor, functionName: 'programIssuer', args: [c.programId] }),
    client.readContract({ ...anchor, functionName: 'status', args: [c.programId, c.semesterId] }),
  ])
  return {
    card: {
      programId: c.programId,
      cardHash: c.cardHash,
      subject: c.subject,
      reasonHash: c.reasonHash,
      holder: c.holder,
      issuer: c.issuer,
      semesterId: Number(c.semesterId),
      issuedAt: Number(c.issuedAt),
      validUntil: Number(c.validUntil),
      revokedAt: Number(c.revokedAt),
      replacedBy: Number(c.replacedBy),
    },
    state: CARD_STATE[state] ?? 'TIDAK_ADA',
    programIssuer,
    semesterStatus: STATUS[status] ?? 'MENUNGGU',
  }
}

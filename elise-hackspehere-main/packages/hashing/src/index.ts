// Canonical record encoding shared by campus API and attester node.
// Both sides MUST build roots with this module, or dual attestation breaks.
import { StandardMerkleTree } from '@openzeppelin/merkle-tree'
import { encodeAbiParameters, type Hex, keccak256, parseAbiParameters } from 'viem'
import { isContextRecord } from './contexts.ts'

export * from './contexts.ts'

export const LEAF_TYPES = ['bytes32', 'string', 'uint8', 'string', 'uint16', 'uint32']
const leafParams = parseAbiParameters('bytes32, string, uint8, string, uint16, uint32')

export type GradeRecord = {
  nim: string
  salt: Hex // random 32 bytes per student per semester
  courseCode: string
  credits: number
  letterGrade: string
  score: number | string // 0..100, two decimals
  version: number
}

export type Leaf = [Hex, string, number, string, number, number]

export const nimHash = (nim: string, salt: Hex): Hex =>
  keccak256(encodeAbiParameters(parseAbiParameters('string, bytes32'), [nim.trim().toUpperCase(), salt]))

export function canonical(r: GradeRecord): Leaf {
  const scoreX100 = Math.round(Number(r.score) * 100)
  if (!Number.isInteger(scoreX100) || scoreX100 < 0 || scoreX100 > 10000) throw new Error(`bad score: ${r.score}`)
  return [nimHash(r.nim, r.salt), r.courseCode.trim().toUpperCase(), r.credits, r.letterGrade.trim().toUpperCase(), scoreX100, r.version]
}

// ---- graduation (yudisium) ----
// Feeder carries graduation/dropout status with the semester report. ELISE puts the decision in the same
// Merkle tree as one reserved record per graduate, so DiplomaSBT can demand a proof that both the campus and
// PDDikti agreed this student graduated. score = cumulative GPA (0.00–4.00), credits 0.
export const YUDISIUM = 'YUDISIUM'
export const LULUS = 'LULUS'
export const graduationRecord = (nim: string, salt: Hex, gpa: string | number): GradeRecord => ({
  nim,
  salt,
  courseCode: YUDISIUM,
  credits: 0,
  letterGrade: LULUS,
  score: gpa,
  version: 1,
})
export const isGraduation = (r: Pick<GradeRecord, 'courseCode'>) => r.courseCode.trim().toUpperCase() === YUDISIUM
/** A course grade: neither the YUDISIUM record nor a reserved per-context record (see contexts.ts). */
export const isCourseRecord = (r: Pick<GradeRecord, 'courseCode'>) => !isGraduation(r) && !isContextRecord(r)

/** StandardMerkleTree leaf: keccak256(keccak256(abi.encode(fields))). What the verifier recomputes. */
export const leafHash = (leaf: Leaf): Hex =>
  keccak256(keccak256(encodeAbiParameters(leafParams, [leaf[0], leaf[1], leaf[2], leaf[3], leaf[4], leaf[5]])))

export function buildTree(records: GradeRecord[]) {
  const tree = StandardMerkleTree.of(records.map(canonical), LEAF_TYPES)
  return { tree, root: tree.root as Hex, count: records.length }
}

/** Single-course proof package (fits a QR). */
export function proofFor(tree: StandardMerkleTree<Leaf>, record: GradeRecord, programId: Hex, semesterId: number) {
  const leaf = canonical(record)
  const proof = tree.getProof(leaf) as Hex[]
  return { programId, semesterId, fields: leaf, proof }
}

// ---- payment receipts (PaymentLedger) ----
// Bank and campus hash the same settlement independently. `ref` is 32 random bytes the bank creates at payment time
// and hands to the payer and the campus; it salts the hash so amounts and NIMs can't be guessed from the chain.
// The fee type is hashed as its on-chain code, so the receipt commits to what was paid for.

/** Fee type codes, identical to the constants in contracts/src/FeeTypes.sol. */
export const FEE_TYPE = { UKT: 1, SPI_IPI: 2, WISUDA: 3, KKN: 4, DENDA: 5, LAINNYA: 6 } as const
export type FeeType = keyof typeof FEE_TYPE
export const feeTypeCode = (t: FeeType): number => {
  const code = FEE_TYPE[t]
  if (code === undefined) throw new Error(`unknown fee type: ${t}`)
  return code
}

export type Payer = 'MAHASISWA' | 'KIP'
export type PaymentRecord = {
  programId: Hex
  nim: string
  semester: number
  payer: Payer
  feeType: FeeType
  amount: number
  paidAt: number
  ref: Hex
}
export const RECEIPT_DOMAIN = 'ELISE/payment/v2'
const receiptParams = parseAbiParameters('string, bytes32, string, uint32, string, uint8, uint256, uint64, bytes32')

export const receiptHash = (p: PaymentRecord): Hex =>
  keccak256(
    encodeAbiParameters(receiptParams, [
      RECEIPT_DOMAIN,
      p.programId,
      p.nim.trim().toUpperCase(),
      p.semester,
      p.payer,
      feeTypeCode(p.feeType),
      BigInt(Math.round(p.amount)),
      BigInt(p.paidAt),
      p.ref,
    ]),
  )

// ---- commit-reveal seal (AcademicAnchor.sealOf) ----
// Each side seals keccak256(abi.encode(root, count, salt, sealer, programId, semesterId)) and reveals only after
// both seals are in. The salt must be kept until reveal; losing it means opening a new round.
const sealParams = parseAbiParameters('bytes32, uint32, bytes32, address, bytes32, uint32')
export const sealOf = (root: Hex, count: number, salt: Hex, sealer: Hex, programId: Hex, semesterId: number): Hex =>
  keccak256(encodeAbiParameters(sealParams, [root, count, salt, sealer, programId, semesterId]))

// ---- amount commitment (EducationFund.amountHash / receivedHash, PaymentLedger refunds) ----
// Amounts never go on-chain: the funder (or the bank, for a refund) commits keccak256(abi.encode(amount, salt)); the
// student later signs the commitment of what actually arrived, with the same salt. Equal → ACKNOWLEDGED /
// REFUND_CONFIRMED, different → DISPUTED / REFUND_DISPUTED.
const commitmentParams = parseAbiParameters('uint256, bytes32')
export const amountCommitment = (amount: bigint | number, salt: Hex): Hex =>
  keccak256(encodeAbiParameters(commitmentParams, [BigInt(amount), salt]))

// ---- objection statement (ObjectionRegistry.evidenceHash) ----
// The student's objection text never goes on-chain. What the wallet signs as `evidenceHash` is this commitment to the
// course, the text and an optional notarized document (its SHA-256, DocumentRegistry), salted with 32 random bytes so a
// short text can't be guessed from the chain. Whoever holds the text and the salt can show it is what was signed.
export const OBJECTION_STATEMENT_DOMAIN = 'ELISE/keberatan/v1'
const statementParams = parseAbiParameters('string, string, string, bytes32, bytes32')
export type ObjectionStatement = {
  courseCode: string
  text: string
  /** SHA-256 of a supporting document, or the zero hash */
  document: Hex
  salt: Hex
}
/** The text as it is committed: Unicode NFC, trimmed. */
export const objectionText = (text: string) => text.normalize('NFC').trim()
export const objectionStatementHash = (s: ObjectionStatement): Hex =>
  keccak256(
    encodeAbiParameters(statementParams, [
      OBJECTION_STATEMENT_DOMAIN,
      s.courseCode.trim().toUpperCase(),
      objectionText(s.text),
      s.document,
      s.salt,
    ]),
  )

// ---- NIK binding (EthereumDIDRegistry attribute) ----
// A student binds their NIK to their DID (did:ethr:<wallet>) after the population registry confirmed it. Only a salted
// commitment goes on-chain, as the attribute value: keccak256(abi.encode("ELISE/nik/v1", nik, salt)). The salt is 32
// random bytes made in the student's browser and kept there; with it (and the NIK) the student can later show the
// binding to someone. Without the salt the commitment says nothing: a NIK alone has too little entropy to hide.
export const NIK_DOMAIN = 'ELISE/nik/v1'
/** Attribute name as the registry's bytes32: "elise/nikHash", right-padded with zeros. */
export const NIK_ATTRIBUTE: Hex = '0x656c6973652f6e696b4861736800000000000000000000000000000000000000'
/** How long a binding is valid once set (the registry emits validTo = block time + this). */
export const NIK_VALIDITY_SEC = 10 * 365 * 24 * 3600

/** The 16 digits of a NIK (spaces and dots in the input are dropped); throws for anything else. */
export function normalizeNik(nik: string): string {
  const digits = String(nik ?? '').replace(/[\s.]/g, '')
  if (!/^\d{16}$/.test(digits)) throw new Error('NIK harus 16 digit')
  return digits
}

export const isNik = (nik: string) => /^\d{16}$/.test(String(nik ?? '').replace(/[\s.]/g, ''))

const nikParams = parseAbiParameters('string, string, bytes32')
export const nikCommitment = (nik: string, salt: Hex): Hex =>
  keccak256(encodeAbiParameters(nikParams, [NIK_DOMAIN, normalizeNik(nik), salt]))

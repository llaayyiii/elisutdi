// Document and canonical-leaf hashing, as pure functions. No I/O, no printing.
import { canonical, isGraduation, leafHash, nimHash } from '@elise/hashing'
import { type Hex, keccak256, sha256 } from 'viem'

/** A campus grade record: the input to the canonical dual-attestation leaf encoding. */
export interface GradeRecord {
  /** student number */
  nim: string
  /** random 32 bytes, one per student per semester */
  salt: Hex
  courseCode: string
  credits: number
  letterGrade: string
  /** 0..100 with two decimals (or the cumulative GPA for a YUDISIUM record) */
  score: number | string
  version: number
}

export interface CanonicalLeaf {
  /** StandardMerkleTree leaf hash (what the on-chain verifier recomputes) */
  leaf: Hex
  /** salted NIM commitment */
  nimHash: Hex
  courseCode: string
  credits: number
  letterGrade: string
  scoreX100: number
  version: number
  /** true for a YUDISIUM graduation record, false for a course grade */
  graduation: boolean
}

export interface DocumentHashResult {
  size: number
  sha256: Hex
  keccak256: Hex
  /** present only when the bytes are a JSON ELISE grade record */
  merkleLeaf?: CanonicalLeaf
}

/** SHA-256 of arbitrary bytes, hex-encoded. */
export const sha256Hex = (data: Uint8Array): Hex => sha256(data)

/** keccak256 of arbitrary bytes, hex-encoded. */
export const keccak256Hex = (data: Uint8Array): Hex => keccak256(data)

/** Build the canonical ELISE Merkle leaf for a grade record (the dual-attestation leaf encoding). */
export function canonicalLeaf(record: GradeRecord): CanonicalLeaf {
  const leaf = canonical(record)
  return {
    leaf: leafHash(leaf),
    nimHash: nimHash(record.nim, record.salt),
    courseCode: leaf[1],
    credits: leaf[2],
    letterGrade: leaf[3],
    scoreX100: leaf[4],
    version: leaf[5],
    graduation: isGraduation(record),
  }
}

/**
 * Hash a document's bytes with SHA-256 and keccak256, and, when the bytes are a JSON ELISE grade record,
 * also compute its canonical dual-attestation Merkle leaf.
 */
export function hashDocument(data: Uint8Array): DocumentHashResult {
  const result: DocumentHashResult = {
    size: data.byteLength,
    sha256: sha256(data),
    keccak256: keccak256(data),
  }

  try {
    const parsed = JSON.parse(Buffer.from(data).toString('utf8'))
    if (parsed && typeof parsed === 'object' && 'nim' in parsed && 'courseCode' in parsed && 'salt' in parsed) {
      result.merkleLeaf = canonicalLeaf(parsed as GradeRecord)
    }
  } catch {
    // Not a JSON grade record; leave merkleLeaf undefined.
  }

  return result
}

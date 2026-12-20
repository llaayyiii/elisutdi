// Selective disclosure of courses. A disclosure is one reported record, its course title, and a Merkle proof
// against that semester's agreed root. The signed VC commits to it with a salted digest, so a verifier can check
// each revealed grade against what the campus and PDDikti agreed to, and learns nothing about the courses the
// holder kept closed beyond how many there are.
import { canonical, type GradeRecord, type Leaf, leafHash } from '@elise/hashing'
import { encodeAbiParameters, type Hex, keccak256, parseAbiParameters } from 'viem'
import type { Locale } from './labels.ts'
import type { DiplomaVC, ReportRecord } from './vc.ts'

export type CourseDisclosure = {
  /** per-course secret that keeps the digest unguessable */
  salt: Hex
  semesterId: number
  title: string
  record: ReportRecord
  /** against the agreed root of `semesterId` */
  proof: Hex[]
}

/** A campus-side grade record (with NIM and salt) in the on-chain Record shape. */
export function toReportRecord(r: GradeRecord): ReportRecord {
  const [nimHash, courseCode, credits, letterGrade, scoreX100, version] = canonical(r)
  return { nimHash, courseCode, credits, letterGrade, scoreX100, version }
}

const leafTuple = (r: ReportRecord): Leaf => [r.nimHash, r.courseCode, r.credits, r.letterGrade, r.scoreX100, r.version]

/** StandardMerkleTree leaf of a record, as AcademicAnchor.leafOf computes it. */
export const recordLeaf = (r: ReportRecord) => leafHash(leafTuple(r))

const digestParams = parseAbiParameters('bytes32 salt, uint32 semesterId, string title, bytes32 leaf')

/** Commits to the grade (through its leaf) and to the title, so neither can be swapped after signing. */
export const disclosureDigest = (d: CourseDisclosure): Hex =>
  keccak256(encodeAbiParameters(digestParams, [d.salt, d.semesterId, d.title, recordLeaf(d.record)]))

export type DisclosureCheck = { ok: true; leaf: Hex; root: Hex } | { ok: false; reason: string }

/**
 * Off-chain checks of one revealed course: the campus signed it into this VC, the record belongs to this
 * student in that semester, and its proof reaches that semester's root listed in the VC. Whether that root
 * was agreed on-chain is a separate check (verifyDiplomaPackage `sources`).
 */
export function checkDisclosure(vc: DiplomaVC, d: CourseDisclosure, locale: Locale = 'id'): DisclosureCheck {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const { achieved, elise } = vc.credentialSubject
  let digest: Hex
  try {
    digest = disclosureDigest(d)
  } catch {
    return { ok: false, reason: L('format disclosure tidak valid', 'the disclosure format is invalid') }
  }
  if (!achieved.courseDigests.includes(digest))
    return {
      ok: false,
      reason: L(
        'tidak termasuk mata kuliah yang ditandatangani kampus di ijazah ini',
        'not one of the courses the campus signed into this diploma',
      ),
    }
  const source = elise.sources.find(s => s.semesterId === d.semesterId)
  if (!source) return { ok: false, reason: L('semesternya tidak tercantum di ijazah', 'its semester is not listed on the diploma') }
  if (source.nimHash !== d.record.nimHash)
    return { ok: false, reason: L('record ini milik mahasiswa lain', 'this record belongs to another student') }
  const leaf = recordLeaf(d.record)
  if (!verifyMerkle(source.root, leaf, d.proof))
    return {
      ok: false,
      reason: L('bukti Merkle tidak cocok dengan laporan semester itu', 'the Merkle proof does not match that semester report'),
    }
  return { ok: true, leaf, root: source.root }
}

const pairParams = parseAbiParameters('bytes32, bytes32')

/** OpenZeppelin MerkleProof.verify (sorted pairs), usable against any historical root, not only the current one. */
export function verifyMerkle(root: Hex, leaf: Hex, proof: Hex[]): boolean {
  const pair = (a: Hex, b: Hex) => keccak256(encodeAbiParameters(pairParams, BigInt(a) < BigInt(b) ? [a, b] : [b, a]))
  try {
    return proof.reduce<Hex>((node, sibling) => pair(node, sibling), leaf).toLowerCase() === root.toLowerCase()
  } catch {
    return false
  }
}

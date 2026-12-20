// Diploma Verifiable Credential (W3C VC 2.0 shape, close to the EBSI Verifiable Diploma), version 2.
// The signed VC carries no grades: every course is committed as a salted digest, and the holder reveals the
// courses they choose as disclosures (see disclosure.ts). The campus signs vcHash(unsigned VC) as an EIP-191
// message, and the same hash is what DiplomaSBT stores as `credentialHash`.
import { type Hex, keccak256, recoverMessageAddress, toHex } from 'viem'
import { didOf } from './did.ts'

/** One reported record, the same fields as AcademicAnchor.Record and @elise/hashing canonical(). */
export type ReportRecord = { nimHash: Hex; courseCode: string; credits: number; letterGrade: string; scoreX100: number; version: number }

/** A semester the courses came from: its agreed root and the student's salted NIM hash in that report. */
export type DiplomaSource = { semesterId: number; root: Hex; nimHash: Hex }

export type DiplomaVC = {
  '@context': string[]
  type: string[]
  id: string
  issuer: { id: string; name: string }
  validFrom: string
  credentialSubject: {
    /** did:ethr of the holder wallet the SBT is minted to */
    id: string
    name: string
    achieved: {
      title: string
      awardingBody: string
      semesterId: number
      credits: number
      /** cumulative GPA, two decimals; equals the score of the agreed YUDISIUM record */
      gpa: string
      courseCount: number
      /** sorted digests of every course disclosure; only the holder has the disclosures themselves */
      courseDigests: Hex[]
    }
    elise: {
      programId: Hex
      /** graduation semester and its agreed root (DiplomaSBT `sourceRoot`) */
      semesterId: number
      sourceRoot: Hex
      /** salted NIM hash of the YUDISIUM record DiplomaSBT verified at mint */
      subject: Hex
      sources: DiplomaSource[]
    }
  }
  proof?: VcProof
}

/** What every ELISE diploma VC says about itself; a shared link leaves these out (see package.ts). */
export const DIPLOMA_VC_CONTEXT: readonly string[] = ['https://www.w3.org/ns/credentials/v2']
export const DIPLOMA_VC_TYPE: readonly string[] = ['VerifiableCredential', 'VerifiableAttestation', 'VerifiableDiploma']
export const DIPLOMA_PROOF_TYPE = 'EcdsaSecp256k1RecoverySignature2020'
export const DIPLOMA_PROOF_PURPOSE = 'assertionMethod'

export type VcProof = { type: string; created: string; verificationMethod: string; proofPurpose: string; proofValue: Hex }

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map(k => [k, sortKeys((v as Record<string, unknown>)[k])]),
    )
  return v
}

/** Deterministic JSON: object keys sorted at every level, no whitespace. */
export const canonicalJson = (v: unknown) => JSON.stringify(sortKeys(v))

export function unsignedOf(vc: DiplomaVC): DiplomaVC {
  const { proof: _proof, ...rest } = vc
  return rest
}

/** What the issuer signs and what DiplomaSBT stores as credentialHash. The proof block is excluded. */
export const vcHash = (vc: DiplomaVC): Hex => keccak256(toHex(canonicalJson(unsignedOf(vc))))

/** Address that signed vcHash (EIP-191 over the raw 32 bytes). Throws when the VC has no proof. */
export async function recoverIssuer(vc: DiplomaVC): Promise<Hex> {
  if (!vc.proof?.proofValue) throw new Error('VC tanpa tanda tangan')
  return recoverMessageAddress({ message: { raw: vcHash(vc) }, signature: vc.proof.proofValue })
}

/** Attach the issuer's signature over vcHash(unsigned). The key stays with the caller. */
export function withProof(unsigned: DiplomaVC, issuer: Hex, signature: Hex): DiplomaVC {
  return {
    ...unsignedOf(unsigned),
    proof: {
      type: DIPLOMA_PROOF_TYPE,
      created: unsigned.validFrom,
      verificationMethod: `${didOf(issuer)}#controller`,
      proofPurpose: DIPLOMA_PROOF_PURPOSE,
      proofValue: signature,
    },
  }
}

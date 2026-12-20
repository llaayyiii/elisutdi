// Credential verification, as a pure function. Returns a typed result and never prints; the CLI layer formats it.
import { addressOfDid, type DiplomaPackage, decodeDiplomaPackage, recordLeaf, recoverIssuer, verifyMerkle } from '@elise/credentials'
import type { Hex } from 'viem'

export interface VerificationCheck {
  name: string
  ok: boolean
  message: string
}

export interface VerificationSummary {
  format: 'elise-package' | 'w3c-vc' | 'merkle-proof' | 'unknown'
  valid: boolean
  type?: string
  issuer?: string
  subject?: string
  details: Record<string, unknown>
  checks: VerificationCheck[]
}

/**
 * Verify an ELISE academic credential and return a typed, print-free summary.
 *
 * Accepts either the raw text of a credential file or an already-parsed object. It recognises, in order:
 *  - a compact shared diploma link (v3 encoded package),
 *  - a full diploma package (W3C VC v2 + selective disclosures + yudisium proof),
 *  - a standalone Merkle proof, and
 *  - a plain W3C Verifiable Credential (did:ethr issuer).
 */
export async function verifyCredential(input: string | Record<string, unknown>): Promise<VerificationSummary> {
  // 1. Compact shared diploma link (v3 encoded package).
  if (typeof input === 'string') {
    const raw = input.trim()
    if (raw.startsWith('ey') && raw.includes('.')) {
      try {
        const decoded = decodeDiplomaPackage(raw)
        return {
          format: 'elise-package',
          valid: true,
          type: 'SharedDiploma',
          issuer: decoded.issuerName,
          subject: decoded.name,
          details: {
            kind: 'shared',
            tokenId: decoded.tokenId,
            issuerName: decoded.issuerName,
            awardingBody: decoded.awardingBody,
            name: decoded.name,
            title: decoded.title,
            gpa: decoded.gpa,
            credits: decoded.credits,
            coursesRevealed: decoded.disclosures.length,
          },
          checks: [{ name: 'package-decoding', ok: true, message: 'Shared diploma package (v3) structure is valid' }],
        }
      } catch {
        // Not a v3 encoded link; fall through to JSON parsing.
      }
    }
  }

  // 2. Parse JSON input.
  let data: Record<string, unknown>
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input)
    } catch {
      throw new Error('Input is not valid JSON or a recognised ELISE credential link.')
    }
  } else {
    data = input
  }

  const checks: VerificationCheck[] = []

  // A. Full diploma package (v: 2).
  if (data.v === 2 && data.vc && data.disclosures && data.graduation) {
    const pkg = data as unknown as DiplomaPackage
    const vc = pkg.vc
    const subject = vc.credentialSubject

    // Issuer signature (EIP-191) against the issuer DID.
    let signatureOk = false
    try {
      const recoveredAddress = await recoverIssuer(vc)
      const expectedAddress = addressOfDid(vc.issuer.id)
      signatureOk = !!expectedAddress && recoveredAddress.toLowerCase() === expectedAddress.toLowerCase()
      checks.push({
        name: 'issuer-signature',
        ok: signatureOk,
        message: signatureOk ? `EIP-191 signature matches the issuer DID (${recoveredAddress})` : 'Signature does not match the issuer DID',
      })
    } catch (e) {
      checks.push({ name: 'issuer-signature', ok: false, message: (e as Error).message })
    }

    // Graduation (yudisium) Merkle proof.
    const gradLeaf = recordLeaf(pkg.graduation.record)
    const gradRoot = subject.elise.sourceRoot
    const gradProofOk = verifyMerkle(gradRoot, gradLeaf, pkg.graduation.proof)
    checks.push({
      name: 'graduation-merkle-proof',
      ok: gradProofOk,
      message: gradProofOk
        ? `Yudisium decree verified against the semester ${subject.elise.semesterId} root`
        : 'Graduation/yudisium proof does not match the consortium root',
    })

    // Selective course disclosures.
    let disclosuresValid = true
    for (const d of pkg.disclosures) {
      const source = subject.elise.sources.find(s => s.semesterId === d.semesterId)
      if (!source) {
        disclosuresValid = false
        break
      }
      const leaf = recordLeaf(d.record)
      if (!verifyMerkle(source.root, leaf, d.proof)) {
        disclosuresValid = false
        break
      }
    }
    checks.push({
      name: 'selective-disclosures',
      ok: disclosuresValid,
      message: disclosuresValid
        ? `All (${pkg.disclosures.length}) revealed course grades verify against their semester Merkle root`
        : 'One of the revealed course grades failed verification',
    })

    const allOk = checks.every(c => c.ok)
    return {
      format: 'elise-package',
      valid: allOk,
      type: 'DiplomaPackage',
      issuer: vc.issuer.id,
      subject: subject.id,
      details: {
        kind: 'package',
        tokenId: pkg.tokenId,
        issuerId: vc.issuer.id,
        issuerName: vc.issuer.name,
        subjectId: subject.id,
        subjectName: subject.name,
        title: subject.achieved.title,
        awardingBody: subject.achieved.awardingBody,
        gpa: subject.achieved.gpa,
        credits: subject.achieved.credits,
        coursesCount: pkg.disclosures.length,
        semesterId: subject.elise.semesterId,
      },
      checks,
    }
  }

  // B. Standalone Merkle proof.
  if ('root' in data && 'leaf' in data && Array.isArray(data.proof)) {
    const root = data.root as Hex
    const leaf = data.leaf as Hex
    const proof = data.proof as Hex[]
    const proofOk = verifyMerkle(root, leaf, proof)
    return {
      format: 'merkle-proof',
      valid: proofOk,
      details: { root, leaf, proofLength: proof.length },
      checks: [{ name: 'merkle-proof', ok: proofOk, message: proofOk ? 'Merkle proof is valid' : 'Merkle proof is invalid' }],
    }
  }

  // C. Plain W3C Verifiable Credential.
  const credentialType = Array.isArray(data.type) ? data.type.join(', ') : (data.type as string) || 'VerifiableCredential'
  const issuer = typeof data.issuer === 'object' && data.issuer !== null ? (data.issuer as { id?: string }).id : (data.issuer as string)
  const credSubject =
    typeof data.credentialSubject === 'object' && data.credentialSubject !== null
      ? (data.credentialSubject as { id?: string; nim?: string })
      : undefined

  const isEthr = !!issuer && addressOfDid(issuer) !== null
  checks.push({
    name: 'issuer-did-ethr',
    ok: isEthr,
    message: isEthr ? `Issuer DID is valid (${issuer})` : 'Issuer is not a valid did:ethr',
  })

  const allOk = checks.every(c => c.ok)
  return {
    format: 'w3c-vc',
    valid: allOk,
    type: credentialType,
    issuer,
    subject: credSubject?.id || credSubject?.nim,
    details: {
      type: credentialType,
      issuer,
      subjectId: credSubject?.id,
      nim: credSubject?.nim,
    },
    checks,
  }
}

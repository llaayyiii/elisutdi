import { existsSync, readFileSync } from 'node:fs'
import { type VerificationSummary, verifyCredential } from '../core/verify.ts'

export type { VerificationSummary } from '../core/verify.ts'

/** CLI wrapper: read a credential file, verify it with the SDK, and print an English report. */
export async function verifyCommand(filePath: string): Promise<VerificationSummary> {
  if (!existsSync(filePath)) {
    throw new Error(`File not found: "${filePath}"`)
  }

  const raw = readFileSync(filePath, 'utf8').trim()
  const summary = await verifyCredential(raw)

  console.log('\n======================================================')
  console.log('ELISE Decentralized Academic Credential Verification')
  console.log('======================================================')
  console.log(`File: ${filePath}`)

  const d = summary.details

  if (summary.format === 'elise-package' && summary.type === 'SharedDiploma') {
    console.log('Format    : Shared Diploma Link (v3 compact package)')
    console.log(`Token ID  : #${d.tokenId}`)
    console.log(`Issuer    : ${d.issuerName}`)
    console.log(`Student   : ${d.name}`)
    console.log(`Degree    : ${d.title}`)
    console.log(`GPA       : ${d.gpa}`)
    console.log(`Credits   : ${d.credits}`)
    console.log(`Courses   : ${d.coursesRevealed} course(s) revealed`)
    console.log('Status    : PACKAGE STRUCTURE VALID')
    console.log('======================================================\n')
    return summary
  }

  if (summary.format === 'elise-package' && summary.type === 'DiplomaPackage') {
    console.log('Format    : Diploma Package (W3C VC v2 + disclosures)')
    console.log(`Token ID  : #${d.tokenId}`)
    console.log(`Issuer    : ${d.issuerName} (${d.issuerId})`)
    console.log(`Recipient : ${d.subjectName} (${d.subjectId})`)
    console.log(`Degree    : ${d.title} (${d.awardingBody})`)
    console.log(`Final GPA : ${d.gpa}`)
    console.log(`Credits   : ${d.credits}`)
    printChecks(summary)
    return summary
  }

  if (summary.format === 'merkle-proof') {
    console.log('Format    : Standalone Merkle Tree Proof')
    console.log(`Root Hash : ${d.root}`)
    console.log(`Leaf Hash : ${d.leaf}`)
    console.log(`Proof     : ${d.proofLength} sibling(s)`)
    console.log(`Status    : ${summary.valid ? 'VALID (member of the Merkle tree)' : 'INVALID'}`)
    console.log('======================================================\n')
    return summary
  }

  // w3c-vc
  console.log('Format    : W3C Verifiable Credential (VC v2)')
  console.log(`Type      : ${d.type}`)
  if (d.issuer) console.log(`Issuer    : ${d.issuer}`)
  if (d.subjectId) console.log(`Recipient : ${d.subjectId}`)
  if (d.nim) console.log(`NIM       : ${d.nim}`)
  printChecks(summary)
  return summary
}

function printChecks(summary: VerificationSummary): void {
  console.log('\n[Cryptographic Audit]')
  for (const c of summary.checks) {
    console.log(`  ${c.ok ? 'OK  ' : 'FAIL'} [${c.name}] ${c.message}`)
  }
  console.log(`\nFinal Status: ${summary.valid ? 'VERIFIED VALID' : 'VERIFICATION FAILED'}`)
  console.log('======================================================\n')
}

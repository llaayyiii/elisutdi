import { existsSync, readFileSync } from 'node:fs'
import { asMerkleProofInput, type MerkleProofInput, verifyProof } from '../core/proof.ts'

export type { MerkleProofInput } from '../core/proof.ts'
/** @deprecated use MerkleProofInput */
export type ProofInput = MerkleProofInput

/** CLI wrapper: read a Merkle proof file, verify it, print the result, and return the boolean verdict. */
export function proofCommand(filePath: string): boolean {
  if (!existsSync(filePath)) {
    throw new Error(`Proof file not found: "${filePath}"`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    throw new Error(`File "${filePath}" is not valid JSON.`)
  }

  const input = asMerkleProofInput(parsed)
  const isValid = verifyProof(input)

  console.log('\n======================================================')
  console.log('ELISE Merkle Tree Proof Verification')
  console.log('======================================================')
  console.log(`File        : ${filePath}`)
  console.log(`Root Hash   : ${input.root}`)
  console.log(`Leaf Hash   : ${input.leaf}`)
  console.log(`Siblings    : ${input.proof.length} node(s)`)
  console.log(`Status      : ${isValid ? 'VALID (member of the Merkle tree)' : 'INVALID (proof failed to verify)'}`)
  console.log('======================================================\n')

  return isValid
}

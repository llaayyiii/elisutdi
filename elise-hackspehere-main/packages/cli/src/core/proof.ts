// Standalone Merkle proof verification, as a pure function.
import { verifyMerkle } from '@elise/credentials'
import type { Hex } from 'viem'

export interface MerkleProofInput {
  root: Hex
  leaf: Hex
  proof: Hex[]
}

/** True if `leaf` is proven to be a member of the tree with the given `root` by `proof`. */
export function verifyProof(input: MerkleProofInput): boolean {
  return verifyMerkle(input.root, input.leaf, input.proof)
}

/** Narrow unknown parsed JSON to a MerkleProofInput, throwing a clear error otherwise. */
export function asMerkleProofInput(data: unknown): MerkleProofInput {
  const d = data as Partial<MerkleProofInput> | null
  if (!d?.root || !d.leaf || !Array.isArray(d.proof)) {
    throw new Error('Proof file must contain "root", "leaf", and "proof" (array).')
  }
  return { root: d.root, leaf: d.leaf, proof: d.proof }
}

// @elise/cli — programmatic SDK surface.
//
// One install exposes ELISE's blockchain trust mechanism: Besu QBFT consortium + public-chain (Base) anchoring,
// W3C Verifiable Credentials with did:ethr issuers, canonical dual-attestation Merkle leaves and proofs, and
// trust-minimised state proofs (eth_getProof against anchored block headers).
//
// Every export here is a pure, typed function that returns data — nothing prints to stdout. The `elise` CLI is a
// thin formatting layer over exactly these functions.

// Configuration (also used by the CLI `config` command).
export { type CliConfig, DEFAULT_CONFIG, getConfigFilePath, loadCliConfig, saveCliConfig } from './config.ts'
// Public-chain anchoring & consortium state proofs.
export { type AnchorProofResult, type AnchorStatus, proveAnchoredSlot, readAnchorStatus } from './core/anchor.ts'

// did:ethr identity.
export { createDid, type DidInspection, inspectDid } from './core/did.ts'
// Document & canonical-leaf hashing.
export {
  type CanonicalLeaf,
  canonicalLeaf,
  type DocumentHashResult,
  type GradeRecord,
  hashDocument,
  keccak256Hex,
  sha256Hex,
} from './core/hash.ts'
// Network status.
export { consortiumStatus, type EndpointStatus, type NetworkStatus, networkStatus, publicStatus } from './core/node.ts'
// Merkle proofs.
export { asMerkleProofInput, type MerkleProofInput, verifyProof } from './core/proof.ts'
// Credential verification.
export { type VerificationCheck, type VerificationSummary, verifyCredential } from './core/verify.ts'

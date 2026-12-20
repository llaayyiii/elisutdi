// did:ethr helpers, as pure functions.
import { addressOfDid, didOf } from '@elise/credentials'
import { type Hex, isAddress } from 'viem'

export interface DidInspection {
  did: string
  /** the checksummed EVM address, or null if the DID is not a valid did:ethr */
  address: Hex | null
  valid: boolean
}

/** Inspect a did:ethr string: resolve its EVM address and report validity. */
export function inspectDid(did: string): DidInspection {
  const address = addressOfDid(did)
  return { did, address, valid: address !== null }
}

/** Format an EVM address as an ELISE did:ethr identifier. Throws if the address is invalid. */
export function createDid(address: string): string {
  if (!isAddress(address)) {
    throw new Error(`Invalid Ethereum address: "${address}"`)
  }
  return didOf(address)
}

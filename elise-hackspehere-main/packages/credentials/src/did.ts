// did:ethr identifiers for campus keys and student wallets (no network part: the ELISE consortium is implied).
import { getAddress, type Hex, isAddress } from 'viem'

export const didOf = (address: string) => `did:ethr:${getAddress(address)}`

/** Address inside a did:ethr (checksummed), or null when the string is not one. */
export function addressOfDid(did: string): Hex | null {
  const m = /^did:ethr:(?:[a-z0-9-]+:)?(0x[0-9a-fA-F]{40})$/.exec(did.trim())
  return m?.[1] && isAddress(m[1], { strict: false }) ? getAddress(m[1]) : null
}

export const sameAddress = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

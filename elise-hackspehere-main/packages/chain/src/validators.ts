// The consortium's QBFT validators as a verifier pins them: each address with the institution that runs it. A
// verifier checks block seals against this list from its own configuration (docs/deployments/consortium/validators.json,
// the verifier's config.json, verify-api's VALIDATORS_FILE), never against the validator list a block or RPC reports.
// Browser-safe.
import { getAddress, type Hex, isAddress } from 'viem'

export type PinnedValidator = { address: Hex; name: string }

/**
 * `[{address, name}]`, or a file `{chainId?, validators: [{address, name}]}`. Throws an Indonesian message on a bad entry
 * or a repeated address; an empty list is allowed (no pinned set).
 */
export function parseValidators(raw: unknown): PinnedValidator[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as { validators?: unknown }).validators : undefined
  if (!Array.isArray(list)) throw new Error('daftar validator harus [{address, name}]')
  const seen = new Set<string>()
  return list.map((v, i) => {
    const { address, name } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (typeof address !== 'string' || !isAddress(address, { strict: false })) throw new Error(`validator #${i + 1}: alamat tidak valid`)
    if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new Error(`validator #${i + 1}: nama wajib (≤ 60 karakter)`)
    const key = address.toLowerCase()
    if (seen.has(key)) throw new Error(`validator #${i + 1}: alamat ${address} terdaftar dua kali`)
    seen.add(key)
    return { address: getAddress(address), name: name.trim() }
  })
}

// The public chain ELISE anchors to: either a local anvil deployed by `pnpm demo` (DeployPublic's
// deployments/public-<chainId>.json) or an existing remote deployment described in docs/deployments/<network>.json
// (name, RPC, contracts, roles). Browser-safe: no filesystem, no keys.
import { type Hex, isAddress, type PublicClient } from 'viem'
import { anchorRegistryAbi } from './abi/index.ts'
import type { PublicDeployment } from './index.ts'

export type PublicNetwork = {
  /** what people call it ("Base Sepolia"); null for a local deployment file, which does not name its network */
  name: string | null
  chainId: number
  /** the RPC the deployment file names (a remote network); null for a local deployment file */
  rpcUrl: string | null
  /** block explorer base URL without a trailing slash (https://sepolia.basescan.org); null when there is none */
  explorer: string | null
  deployment: PublicDeployment
  /** holder of ANCHORER on the registry, when the file says */
  anchorer: Hex | null
}

/** Explorers of the public networks ELISE may anchor to, for files that do not name one. */
export const KNOWN_EXPLORERS: Record<number, string> = {
  84532: 'https://sepolia.basescan.org',
  8453: 'https://basescan.org',
}

const addrOf = (v: unknown): Hex | null => (typeof v === 'string' && isAddress(v, { strict: false }) ? (v as Hex) : null)
const urlOf = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol) ? v.replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

/**
 * Reads either shape of public deployment JSON:
 *
 * - docs/deployments/<network>.json: `{network, chainId, rpc, contracts: {AnchorRegistry, GovernanceCouncil}, roles: {anchorer}, explorer?}`
 * - DeployPublic's deployments/public-<chainId>.json: `{chainId, council, anchorRegistry}`
 *
 * Throws an Indonesian message naming the missing fields.
 */
export function parsePublicNetwork(raw: unknown): PublicNetwork {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const contracts = (c.contracts && typeof c.contracts === 'object' ? c.contracts : {}) as Record<string, unknown>
  const roles = (c.roles && typeof c.roles === 'object' ? c.roles : {}) as Record<string, unknown>
  const remote = 'contracts' in c
  const chainId = c.chainId
  const anchorRegistry = addrOf(remote ? contracts.AnchorRegistry : c.anchorRegistry)
  const council = addrOf(remote ? contracts.GovernanceCouncil : c.council)
  const rpcUrl = remote ? urlOf(c.rpc ?? c.rpcUrl) : null
  const bad = [
    ...(Number.isSafeInteger(chainId) && (chainId as number) > 0 ? [] : ['chainId']),
    ...(anchorRegistry ? [] : [remote ? 'contracts.AnchorRegistry' : 'anchorRegistry']),
    ...(council ? [] : [remote ? 'contracts.GovernanceCouncil' : 'council']),
    ...(remote && !rpcUrl ? ['rpc'] : []),
  ]
  if (bad.length) throw new Error(`deployment chain publik tidak valid: ${bad.join(', ')}`)
  const id = chainId as number
  return {
    name: remote && typeof c.network === 'string' && c.network.trim() ? c.network.trim() : null,
    chainId: id,
    rpcUrl,
    explorer: remote ? (urlOf(c.explorer) ?? KNOWN_EXPLORERS[id] ?? null) : null,
    deployment: { chainId: id, council: council as Hex, anchorRegistry: anchorRegistry as Hex },
    anchorer: addrOf(roles.anchorer),
  }
}

export const explorerTxUrl = (explorer: string, hash: string) => `${explorer}/tx/${hash}`
export const explorerBlockUrl = (explorer: string, block: number | bigint) => `${explorer}/block/${block}`
export const explorerAddressUrl = (explorer: string, address: string) => `${explorer}/address/${address}`

export type AnchorTx = { txHash: Hex; publicBlock: number }

/** Blocks per eth_getLogs call: public endpoints refuse wide ranges (sepolia.base.org allows 200). */
export const LOG_RANGE = 200

/**
 * The public-chain transaction that anchored consortium block `consortiumBlock`, found from the anchor's timestamp
 * (`AnchorRegistry.anchoredAt`): the public block is estimated from the chain's average block time, then the
 * `Anchored(blockNumber)` event is searched in a window of LOG_RANGE blocks around it, then in the windows just before
 * and after (the estimate is off when block times vary). Null when the
 * RPC refuses the log query or the event is not found: the anchor itself is read with eth_call, this only adds the
 * transaction link.
 */
export async function findAnchorTx(
  client: PublicClient,
  registry: Hex,
  consortiumBlock: number | bigint,
  anchoredAt: number,
): Promise<AnchorTx | null> {
  if (!anchoredAt) return null
  try {
    const head = await client.getBlock({ blockTag: 'latest' })
    const span = head.number > 1000n ? 1000n : head.number
    const ref = span > 0n ? await client.getBlock({ blockNumber: head.number - span }) : head
    const secPerBlock = span > 0n ? Math.max(0.1, Number(head.timestamp - ref.timestamp) / Number(span)) : 1
    const back = BigInt(Math.max(0, Math.round((Number(head.timestamp) - anchoredAt) / secPerBlock)))
    const guess = head.number > back ? head.number - back : 0n
    const half = BigInt(LOG_RANGE / 2)
    const range = BigInt(LOG_RANGE)
    for (const shift of [0n, -range, range]) {
      const center = guess + shift
      if (center + half < 0n || center - half > head.number) continue
      const fromBlock = center > half - 1n ? center - half + 1n : 0n
      const toBlock = center + half < head.number ? center + half : head.number
      const logs = await client.getContractEvents({
        address: registry,
        abi: anchorRegistryAbi,
        eventName: 'Anchored',
        args: { blockNumber: BigInt(consortiumBlock) },
        fromBlock,
        toBlock,
      })
      const log = logs.at(-1)
      if (log?.transactionHash && log.blockNumber !== null) return { txHash: log.transactionHash, publicBlock: Number(log.blockNumber) }
    }
    return null
  } catch {
    return null
  }
}
